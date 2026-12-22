import fs from 'node:fs';
import path from 'node:path';
import { NightShiftConfig } from '../config.js';
import { FindingRecord, LedgerState, saveLedger } from '../ledger.js';
import { logStep } from '../logger.js';

export interface RemediationProposal {
  finding_id: string;
  vulnerability_type: string;
  severity: FindingRecord['severity'];
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  patch_basis: 'source_based' | 'illustrative';
  affected_files: string[];
  line_range: string;
  source_evidence: string;
  root_cause: string;
  recommended_fix: string;
  proposed_patch: string;
  patch_explanation: string;
  complexity_analysis: {
    time_before: string;
    time_after: string;
    space_before: string;
    space_after: string;
    reasoning: string;
  };
  performance_impact: string;
  compatibility_risks: string;
  regression_tests: string[];
  exploit_replay_instructions: string;
  rollback_plan: string;
  acceptance_criteria: string[];
  ai_agent_instructions: string;
  status: 'REMEDIATION_PROPOSED';
}

const REMEDIATION_DIR = path.resolve(process.cwd(), 'reports', 'remediation');

function safeReadSourceSnippet(targetRepoPath: string, component: string): {
  found: boolean;
  resolvedPath: string;
  snippet: string;
  lineRange: string;
} {
  const resolved = path.resolve(targetRepoPath, component);
  const root = path.resolve(targetRepoPath);
  if (!resolved.startsWith(root) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    return {
      found: false,
      resolvedPath: component,
      snippet: 'Insufficient source context: file not found or inaccessible in TARGET_REPO_PATH.',
      lineRange: 'unknown',
    };
  }
  const lines = fs.readFileSync(resolved, 'utf8').split(/\r?\n/);
  const maxLines = Math.min(lines.length, 40);
  const numbered = lines.slice(0, maxLines).map((l, i) => `${i + 1}: ${l}`).join('\n');
  return {
    found: true,
    resolvedPath: component,
    snippet: numbered,
    lineRange: `1-${maxLines}`,
  };
}

function buildGuidance(finding: FindingRecord): Pick<
  RemediationProposal,
  'root_cause' | 'recommended_fix' | 'proposed_patch' | 'patch_explanation' | 'complexity_analysis' | 'performance_impact' | 'compatibility_risks' | 'regression_tests'
> {
  const cat = finding.category.toLowerCase();
  if (cat.includes('sql')) {
    return {
      root_cause: 'Untrusted input is concatenated directly into a SQL query string, allowing query structure manipulation.',
      recommended_fix: 'Use parameterized queries / prepared statements instead of string concatenation.',
      proposed_patch: 'const query = "SELECT id, email FROM users WHERE id = ?";\nreturn [query, userId];',
      patch_explanation: 'Separates SQL structure from user-supplied data so the database driver binds parameters safely.',
      complexity_analysis: {
        time_before: 'O(n) string concatenation where n = input length',
        time_after: 'O(1) query template + O(n) driver parameter binding',
        space_before: 'O(n) interpolated SQL string',
        space_after: 'O(n) parameter tuple (unchanged asymptotic space)',
        reasoning: 'Eliminates dynamic SQL string assembly while keeping parameter binding linear in input length.',
      },
      performance_impact: 'Neutral to slightly improved (prepared statements can be cached by the database engine).',
      compatibility_risks: 'Callers expecting a raw SQL string must accept a [query, param] tuple.',
      regression_tests: [
        'Normal user ID returns parameterized tuple with intact SQL template.',
        'SQL injection payload (e.g. "\' OR 1=1 --") remains isolated in the parameter slot.',
      ],
    };
  }

  if (cat.includes('secret')) {
    return {
      root_cause: 'Hardcoded fallback secret in source code exposes credentials if the environment variable is unset.',
      recommended_fix: 'Remove hardcoded fallback and fail fast when the required environment variable is missing.',
      proposed_patch: 'const secret = process.env.SEEDED_API_SECRET;\nif (!secret) throw new Error("SEEDED_API_SECRET must be set");\nexport const SEEDED_API_SECRET = secret;',
      patch_explanation: 'Ensures secrets are only supplied at runtime via environment configuration.',
      complexity_analysis: {
        time_before: 'O(1) env lookup and fallback',
        time_after: 'O(1) env lookup and guard check',
        space_before: 'O(1)',
        space_after: 'O(1)',
        reasoning: 'Single startup check adds negligible constant overhead.',
      },
      performance_impact: 'None (evaluated once at module load).',
      compatibility_risks: 'Processes starting without the env var will now fail fast instead of silently using a dev secret.',
      regression_tests: [
        'Throws when SEEDED_API_SECRET is missing or empty.',
        'Exports the configured value when SEEDED_API_SECRET is set.',
      ],
    };
  }

  return {
    root_cause: finding.description || finding.title,
    recommended_fix: `Apply a minimal, localized fix in ${finding.component} addressing: ${finding.title}.`,
    proposed_patch: `// Illustrative guidance — inspect ${finding.component} before editing.\n// Address: ${finding.title}`,
    patch_explanation: 'Requires inspecting the surrounding code and project conventions before finalizing a patch.',
    complexity_analysis: {
      time_before: 'O(1) / depends on surrounding implementation',
      time_after: 'Preserved (verify after patch)',
      space_before: 'O(1) / depends on surrounding implementation',
      space_after: 'Preserved (verify after patch)',
      reasoning: 'Complexity should be confirmed against the concrete diff once inspected by the coding agent.',
    },
    performance_impact: 'Expected minimal; validate with target tests.',
    compatibility_risks: 'Verify public function signatures and existing callers remain unchanged.',
    regression_tests: [
      `Reproduce and verify ${finding.id} is blocked after the fix.`,
      'Run existing target test suite to confirm no regressions.',
    ],
  };
}

export function buildRemediationProposal(
  finding: FindingRecord,
  targetRepoPath: string
): RemediationProposal {
  const source = safeReadSourceSnippet(targetRepoPath, finding.component);
  const guidance = buildGuidance(finding);

  return {
    finding_id: finding.id,
    vulnerability_type: finding.category,
    severity: finding.severity,
    confidence: source.found ? 'HIGH' : 'LOW',
    patch_basis: source.found ? 'source_based' : 'illustrative',
    affected_files: [source.resolvedPath],
    line_range: source.lineRange,
    source_evidence: source.snippet,
    root_cause: guidance.root_cause,
    recommended_fix: guidance.recommended_fix,
    proposed_patch: guidance.proposed_patch,
    patch_explanation: guidance.patch_explanation,
    complexity_analysis: guidance.complexity_analysis,
    performance_impact: guidance.performance_impact,
    compatibility_risks: guidance.compatibility_risks,
    regression_tests: guidance.regression_tests,
    exploit_replay_instructions: finding.exploitScript
      ? `bash ${finding.exploitScript}`
      : 'No exploit script recorded; run manual reproduction steps against the sandbox.',
    rollback_plan: `Revert the patch on ${finding.branch || `fix/${finding.id.toLowerCase()}`} (git checkout -- ${finding.component}).`,
    acceptance_criteria: [
      'Proposed patch reviewed against current source code.',
      'Relevant unit/regression tests pass.',
      'Exploit replay no longer reproduces the vulnerability.',
    ],
    ai_agent_instructions: `Inspect ${finding.component} first. Apply a minimal localized fix for ${finding.id} (${finding.title}). Verify with tests and never auto-merge to main.`,
    status: 'REMEDIATION_PROPOSED',
  };
}

export async function runRemediationArchitectAgent(
  state: LedgerState,
  config: NightShiftConfig
): Promise<LedgerState> {
  if (!fs.existsSync(REMEDIATION_DIR)) {
    fs.mkdirSync(REMEDIATION_DIR, { recursive: true });
  }

  for (const finding of state.findings) {
    if (finding.triageDecision !== 'APPROVED') {
      continue;
    }
    const proposal = buildRemediationProposal(finding, config.targetRepoPath);
    const outPath = path.join(REMEDIATION_DIR, `${finding.id}.json`);
    fs.writeFileSync(outPath, JSON.stringify(proposal, null, 2), 'utf8');
    logStep(
      'ARCHITECT',
      'REMEDIATION_PROPOSED',
      `Generated ${proposal.patch_basis} remediation proposal for ${finding.id} -> ${outPath}`
    );
  }

  return saveLedger(state);
}
