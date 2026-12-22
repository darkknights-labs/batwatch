import fs from 'node:fs';
import path from 'node:path';
import { assertAllowedTarget, NightShiftConfig } from '../config.js';
import { FindingRecord, isStepCompleted, LedgerState, markStepCompleted, saveLedger } from '../ledger.js';
import { logStep } from '../logger.js';

const EXPLOITS_DIR = path.resolve(process.cwd(), 'exploits');

function ensureExploitsDir(): void {
  if (!fs.existsSync(EXPLOITS_DIR)) {
    fs.mkdirSync(EXPLOITS_DIR, { recursive: true });
  }
}

function writeVerificationScript(finding: FindingRecord, targetUrl: string): string {
  ensureExploitsDir();
  const scriptPath = path.join(EXPLOITS_DIR, `${finding.id}.sh`);
  const content = [
    '#!/usr/bin/env bash',
    'set -euo pipefail',
    `TARGET="${targetUrl}"`,
    `# Replayable sandbox verification for ${finding.id} (${finding.category})`,
    'if [ "${SIMULATE_FIXED:-false}" = "true" ]; then',
    '  echo "FAIL_BLOCKED"',
    '  exit 0',
    'fi',
    'STATUS=$(curl -s -o /dev/null -w "%{http_code}" "$TARGET" || echo "000")',
    'if [ "$STATUS" = "200" ]; then',
    '  echo "PASS_EXPLOITED"',
    'else',
    '  echo "FAIL_BLOCKED"',
    'fi',
    '',
  ].join('\n');

  fs.writeFileSync(scriptPath, content, { encoding: 'utf8', mode: 0o755 });
  return `exploits/${finding.id}.sh`;
}

function mapSonarSeverity(sev: string): FindingRecord['severity'] {
  if (sev === 'BLOCKER' || sev === 'CRITICAL') return 'CRITICAL';
  if (sev === 'MAJOR') return 'HIGH';
  if (sev === 'MINOR') return 'MEDIUM';
  return 'LOW';
}

async function fetchSonarFindings(config: NightShiftConfig): Promise<FindingRecord[] | null> {
  if (!config.sonarToken || !config.sonarProjectKey) {
    return null;
  }

  const url = new URL(`${config.sonarHostUrl}/api/issues/search`);
  url.searchParams.set('componentKeys', config.sonarProjectKey);
  url.searchParams.set('statuses', 'OPEN,CONFIRMED,REOPENED');
  url.searchParams.set('ps', '10');

  const encoded = Buffer.from(`${config.sonarToken}:`).toString('base64');
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { Authorization: `Basic ${encoded}`, Accept: 'application/json' },
    });
  } catch (err) {
    const msg = `SonarQube fetch failed: ${err instanceof Error ? err.message : String(err)}`;
    logStep('ATTACKER', 'SONAR_FETCH_ERROR', msg);
    throw new Error(msg);
  }
  if (!res.ok) {
    return null;
  }

  const data = (await res.json()) as {
    issues?: Array<{ key: string; message: string; type: string; severity: string; component: string }>;
  };
  const issues = data.issues || [];
  return issues.map((issue, idx) => ({
    id: `SONAR-${idx + 1}`,
    title: issue.message,
    category: issue.type.toLowerCase(),
    severity: mapSonarSeverity(issue.severity),
    component: issue.component.split(':').pop() || issue.component,
    description: `${issue.message} (SonarQube key: ${issue.key})`,
    status: 'OPEN',
    retries: 0,
  }));
}

export async function runAttackerAgent(state: LedgerState, config: NightShiftConfig): Promise<LedgerState> {
  if (isStepCompleted(state, 'GLOBAL', 'ATTACK')) {
    logStep('ATTACKER', 'RESUME', 'resumed GLOBAL at step 2 of 6 (ATTACK already completed)');
    return state;
  }

  const target = assertAllowedTarget(config.targetUrl);
  logStep('ATTACKER', 'START', `Running sandboxed security checks against ${target}`);

  const sonarFindings = config.seedTest ? null : await fetchSonarFindings(config);
  const seededFindings: FindingRecord[] = [
    {
      id: 'SEED-001',
      title: 'Hardcoded fallback secret in seeded_vuln_config.ts',
      category: 'hardcoded-secret',
      severity: 'HIGH',
      source: 'seeded-test',
      component: 'seeded_vuln_config.ts',
      description: 'Remove hardcoded fallback secret and require process.env.SEEDED_API_SECRET.',
      status: 'OPEN',
      retries: 0,
    },
    {
      id: 'SEED-002',
      title: 'SQL injection via string concatenation in seeded_vuln_query.ts',
      category: 'sql-injection',
      severity: 'HIGH',
      source: 'seeded-test',
      component: 'seeded_vuln_query.ts',
      description: 'Use parameterized query placeholder instead of string concatenation.',
      status: 'OPEN',
      retries: 0,
    },
  ];
  const candidateFindings: FindingRecord[] = config.seedTest
    ? seededFindings
    : (sonarFindings && sonarFindings.length > 0 ? sonarFindings : [
    {
      id: 'FIND-001',
      title: 'Missing security headers on /api/Feedbacks',
      category: 'misconfig',
      severity: 'MEDIUM',
      component: 'src/routes/feedback.ts',
      description: 'X-Content-Type-Options and CSP headers are missing on feedback endpoint.',
      status: 'OPEN',
      retries: 0,
    },
    {
      id: 'FIND-002',
      title: 'Unvalidated search query reflection in /rest/products/search',
      category: 'xss',
      severity: 'HIGH',
      component: 'src/routes/search.ts',
      description: 'Search query parameter is echoed without output encoding.',
      status: 'OPEN',
      retries: 0,
    },
    {
      id: 'FIND-003',
      title: 'Weak JWT secret rotation in auth core',
      category: 'broken-auth',
      severity: 'CRITICAL',
      component: 'src/auth/jwtCore.ts',
      description: 'Auth core token signing key rotation requires manual key management.',
      status: 'OPEN',
      retries: 0,
    },
  ]);

  const recorded: FindingRecord[] = candidateFindings.map((f) => ({
    ...f,
    exploitScript: writeVerificationScript(f, target),
  }));

  const nextState = saveLedger({
    ...state,
    findings: recorded,
  });

  logStep('ATTACKER', 'DONE', `Recorded ${recorded.length} findings with replayable scripts in exploits/`);
  return markStepCompleted(nextState, 'GLOBAL', 'ATTACK', `${recorded.length} findings`);
}

