import fs from 'node:fs';
import path from 'node:path';
import { NightShiftConfig } from '../config.js';
import { FindingRecord, LedgerState, markStepCompleted } from '../ledger.js';
import { logStep } from '../logger.js';

const REPORTS_DIR = path.resolve(process.cwd(), 'reports');

export interface FindingEvidence {
  finding: FindingRecord;
  isSeeded: boolean;
  approved: boolean;
  fixAttempted: boolean;
  tirionLabel: 'Applied' | 'Failed' | 'Already fixed' | 'Not run';
  tirionDetail?: string;
  sourceDiffLabel: 'Present' | 'No changes' | 'Not run';
  unitTestsLabel: 'Passed' | 'Failed' | 'Not run';
  unitTestsDetail?: string;
  sonarLabel: 'Passed' | 'Failed' | 'Unavailable' | 'Not configured';
  sonarDetail: string;
  exploitReplayLabel: 'Blocked' | 'Still exploitable' | 'Error' | 'Not run';
  exploitReplayDetail?: string;
  finalResult: 'FIXED_VERIFIED' | 'NEEDS_HUMAN' | 'REFUSED' | 'OPEN';
}

export interface ExecutionOverview {
  totalDiscovered: number;
  seededCount: number;
  independentCount: number;
  approvedForFixing: number;
  fixAttemptsCompleted: number;
  fixesWithSourceChanges: number;
  noSourceChangesNecessary: number;
  exploitsBlocked: number;
  fullyVerifiedFixes: number;
  needsHumanReview: number;
  refusedForSafety: number;
}

export interface ReportContext {
  runLogPath?: string;
  runLogExists: boolean;
  tokensDisplay: string;
  sonarSummary: string;
  overview: ExecutionOverview;
  evidences: FindingEvidence[];
  failures: string[];
  timeline: Array<{ timestamp: string; step: string; detail: string }>;
}

interface ParsedLogEvidence {
  tirionByFinding: Record<string, { status: 'APPLIED' | 'FAILED' | 'ALREADY_FIXED'; detail?: string }>;
  verifierByFinding: Record<
    string,
    {
      unitTestsPassed?: boolean;
      unitTestDetail?: string;
      sonarGatePassed?: boolean;
      sonarGateStatus?: string;
      exploitBlocked?: boolean;
    }
  >;
}

function parseRunLog(logPath?: string): ParsedLogEvidence {
  const result: ParsedLogEvidence = { tirionByFinding: {}, verifierByFinding: {} };
  if (!logPath || !fs.existsSync(logPath)) {
    return result;
  }

  const lines = fs.readFileSync(logPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim()) continue;

    const tirionApplied = line.match(/\[FIXER\]\s+\[TIRION_APPLIED\]\s+Applied Tirion fix for ([A-Za-z0-9_-]+)/);
    if (tirionApplied) {
      const id = tirionApplied[1];
      const jsonIdx = line.indexOf(' | ');
      let stdout = '';
      if (jsonIdx !== -1) {
        try {
          const parsed = JSON.parse(line.slice(jsonIdx + 3)) as { stdout?: string };
          stdout = parsed.stdout || '';
        } catch {
          stdout = line.slice(jsonIdx + 3);
        }
      }
      const alreadyFixed = /already\s+\*{0,2}fixed\*{0,2}|no changes were needed/i.test(stdout);
      result.tirionByFinding[id] = {
        status: alreadyFixed ? 'ALREADY_FIXED' : 'APPLIED',
        detail: stdout.trim() || undefined,
      };
      continue;
    }

    const tirionFailed = line.match(/\[FIXER\]\s+\[FAILED\]\s+Tirion failed for ([A-Za-z0-9_-]+)/);
    if (tirionFailed) {
      const id = tirionFailed[1];
      result.tirionByFinding[id] = { status: 'FAILED', detail: line };
      continue;
    }

    const verifierMatch = line.match(/\[VERIFIER\]\s+\[(NEEDS_HUMAN|PR_OPENED)\]\s+.*?\b([A-Z]+-\d+)\b/);
    if (verifierMatch) {
      const id = verifierMatch[2];
      const jsonIdx = line.indexOf(' | ');
      if (jsonIdx !== -1) {
        try {
          const parsed = JSON.parse(line.slice(jsonIdx + 3)) as ParsedLogEvidence['verifierByFinding'][string];
          result.verifierByFinding[id] = parsed;
        } catch {
          // ignore malformed JSON tail
        }
      }
    }
  }

  return result;
}

function buildFindingEvidence(
  finding: FindingRecord,
  state: LedgerState,
  logData: ParsedLogEvidence
): FindingEvidence {
  const isSeeded = finding.source === 'seeded-test';
  const approved = finding.triageDecision === 'APPROVED';
  const fixStepDone = Boolean(state.completedSteps[`${finding.id}::FIX`]);
  const verifyStepDone = Boolean(state.completedSteps[`${finding.id}::VERIFY`]);
  const logTirion = logData.tirionByFinding[finding.id];
  const logVerifier = logData.verifierByFinding[finding.id];

  // Tirion execution
  let tirionLabel: FindingEvidence['tirionLabel'] = 'Not run';
  let tirionDetail = finding.tirionDetail || logTirion?.detail;
  const tirionStatus = finding.tirionStatus || logTirion?.status;
  if (tirionStatus === 'ALREADY_FIXED') tirionLabel = 'Already fixed';
  else if (tirionStatus === 'APPLIED') tirionLabel = 'Applied';
  else if (tirionStatus === 'FAILED') tirionLabel = 'Failed';
  else if (fixStepDone) tirionLabel = 'Applied';

  // Source diff
  let sourceDiffLabel: FindingEvidence['sourceDiffLabel'] = 'Not run';
  if (finding.sourceDiffStatus === 'PRESENT') sourceDiffLabel = 'Present';
  else if (finding.sourceDiffStatus === 'NO_CHANGES') sourceDiffLabel = 'No changes';
  else if (tirionLabel === 'Already fixed' || tirionLabel === 'Failed') sourceDiffLabel = 'No changes';
  else if (tirionLabel === 'Applied') sourceDiffLabel = 'Present';

  // Unit tests
  let unitTestsLabel: FindingEvidence['unitTestsLabel'] = 'Not run';
  const unitTestsDetail = finding.unitTestsDetail || logVerifier?.unitTestDetail;
  if (finding.unitTestsStatus === 'PASSED' || logVerifier?.unitTestsPassed === true) {
    unitTestsLabel = 'Passed';
  } else if (finding.unitTestsStatus === 'FAILED' || logVerifier?.unitTestsPassed === false) {
    unitTestsLabel = 'Failed';
  }

  // SonarQube
  let sonarLabel: FindingEvidence['sonarLabel'] = 'Not configured';
  let sonarDetail = finding.sonarDetail || logVerifier?.sonarGateStatus || state.sonarGateStatus || 'Not configured';
  if (finding.sonarStatus === 'PASSED' || logVerifier?.sonarGatePassed === true || sonarDetail === 'OK') {
    sonarLabel = 'Passed';
  } else if (finding.sonarStatus === 'NOT_CONFIGURED' || sonarDetail.startsWith('SKIPPED')) {
    sonarLabel = 'Not configured';
  } else if (
    finding.sonarStatus === 'UNAVAILABLE' ||
    sonarDetail.startsWith('UNAVAILABLE') ||
    sonarDetail.startsWith('UNKNOWN')
  ) {
    sonarLabel = 'Unavailable';
    if (sonarDetail === 'UNAVAILABLE (NONE)') {
      sonarDetail = 'UNAVAILABLE (NONE — no analysis data on SonarQube server)';
    }
  } else if (finding.sonarStatus === 'FAILED' || (verifyStepDone && logVerifier?.sonarGatePassed === false)) {
    sonarLabel = 'Failed';
  }

  // Exploit replay
  let exploitReplayLabel: FindingEvidence['exploitReplayLabel'] = 'Not run';
  const exploitReplayDetail = finding.exploitReplayDetail;
  if (finding.exploitReplayStatus === 'BLOCKED' || logVerifier?.exploitBlocked === true) {
    exploitReplayLabel = 'Blocked';
  } else if (finding.exploitReplayStatus === 'ERROR') {
    exploitReplayLabel = 'Error';
  } else if (finding.exploitReplayStatus === 'STILL_EXPLOITABLE' || logVerifier?.exploitBlocked === false) {
    exploitReplayLabel = 'Still exploitable';
  }

  const finalResult: FindingEvidence['finalResult'] =
    finding.status === 'FIXED' ? 'FIXED_VERIFIED' : finding.status;

  return {
    finding,
    isSeeded,
    approved,
    fixAttempted: fixStepDone || tirionLabel !== 'Not run',
    tirionLabel,
    tirionDetail,
    sourceDiffLabel,
    unitTestsLabel,
    unitTestsDetail,
    sonarLabel,
    sonarDetail,
    exploitReplayLabel,
    exploitReplayDetail,
    finalResult,
  };
}

export function buildReportContext(state: LedgerState, runLogPath?: string): ReportContext {
  const resolvedLogPath =
    runLogPath ?? path.resolve(process.cwd(), 'runs', `${state.runId}.log`);
  const runLogExists = fs.existsSync(resolvedLogPath);
  const logData = parseRunLog(runLogExists ? resolvedLogPath : undefined);

  const evidences = state.findings.map((f) => buildFindingEvidence(f, state, logData));

  const overview: ExecutionOverview = {
    totalDiscovered: evidences.length,
    seededCount: evidences.filter((e) => e.isSeeded).length,
    independentCount: evidences.filter((e) => !e.isSeeded).length,
    approvedForFixing: evidences.filter((e) => e.approved).length,
    fixAttemptsCompleted: evidences.filter((e) => e.fixAttempted).length,
    fixesWithSourceChanges: evidences.filter((e) => e.sourceDiffLabel === 'Present').length,
    noSourceChangesNecessary: evidences.filter((e) => e.sourceDiffLabel === 'No changes').length,
    exploitsBlocked: evidences.filter((e) => e.exploitReplayLabel === 'Blocked').length,
    fullyVerifiedFixes: evidences.filter((e) => e.finalResult === 'FIXED_VERIFIED').length,
    needsHumanReview: evidences.filter((e) => e.finalResult === 'NEEDS_HUMAN').length,
    refusedForSafety: evidences.filter((e) => e.finalResult === 'REFUSED').length,
  };

  const tokensDisplay = state.tokensTracked ? String(state.tokensUsed) : 'Not tracked';

  const firstSonar = evidences.find((e) => e.sonarDetail && e.sonarDetail !== 'UNKNOWN');
  let sonarSummary = firstSonar
    ? `${firstSonar.sonarLabel} (${firstSonar.sonarDetail})`
    : state.sonarGateStatus && state.sonarGateStatus !== 'UNKNOWN'
      ? state.sonarGateStatus
      : 'Unavailable (no quality gate result recorded)';

  const failures: string[] = [...state.notes];
  for (const ev of evidences) {
    if (ev.tirionLabel === 'Failed') {
      failures.push(`${ev.finding.id}: Tirion execution failed${ev.tirionDetail ? ` (${ev.tirionDetail})` : ''}.`);
    }
    if (ev.unitTestsLabel === 'Failed') {
      failures.push(
        `${ev.finding.id}: Unit tests failed${ev.unitTestsDetail ? ` (${ev.unitTestsDetail})` : ''}.`
      );
    }
    if (ev.sonarLabel === 'Unavailable' || ev.sonarLabel === 'Failed') {
      failures.push(`${ev.finding.id}: SonarQube gate ${ev.sonarLabel.toLowerCase()} (${ev.sonarDetail}).`);
    }
    if (ev.exploitReplayLabel === 'Still exploitable' || ev.exploitReplayLabel === 'Error') {
      failures.push(`${ev.finding.id}: Exploit replay ${ev.exploitReplayLabel.toLowerCase()}.`);
    }
  }

  const timeline = Object.entries(state.completedSteps)
    .map(([step, info]) => ({
      timestamp: info.completedAt,
      step,
      detail: info.result || 'completed',
    }))
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  return {
    runLogPath: runLogExists ? resolvedLogPath : undefined,
    runLogExists,
    tokensDisplay,
    sonarSummary,
    overview,
    evidences,
    failures,
    timeline,
  };
}

export function buildMarkdownReport(state: LedgerState, runLogPath?: string): string {
  const ctx = buildReportContext(state, runLogPath);
  const o = ctx.overview;

  const lines: string[] = [
    '# RedBlue Night Shift — Morning Report',
    `Generated: ${new Date().toISOString()}`,
    `Run ID: ${state.runId}`,
    `Tokens Used: ${ctx.tokensDisplay}`,
    `SonarQube Quality Gate: ${ctx.sonarSummary}`,
    `Crashes & Resumes Detected: ${state.crashesDetected}`,
    '',
    '## Execution Overview',
    `- Total findings discovered: ${o.totalDiscovered}`,
    `- Seeded findings vs independently discovered: ${o.seededCount} seeded-test / ${o.independentCount} independent`,
    `- Findings approved for automated fixing: ${o.approvedForFixing}`,
    `- Fix attempts completed: ${o.fixAttemptsCompleted}`,
    `- Fixes with actual source changes: ${o.fixesWithSourceChanges}`,
    `- Findings where no source changes were necessary: ${o.noSourceChangesNecessary}`,
    `- Exploits successfully blocked: ${o.exploitsBlocked}`,
    `- Fully verified fixes (FIXED_VERIFIED): ${o.fullyVerifiedFixes}`,
    `- Findings requiring human review (NEEDS_HUMAN): ${o.needsHumanReview}`,
    `- Findings refused for safety reasons (REFUSED): ${o.refusedForSafety}`,
    '',
    '## Findings & Verification Gates',
  ];

  if (ctx.evidences.length === 0) {
    lines.push('- No findings recorded in this run.');
  } else {
    for (const ev of ctx.evidences) {
      const f = ev.finding;
      const sourceTag = ev.isSeeded ? 'SEEDED TEST' : f.source || 'red-team';
      lines.push(`### ${f.id}: ${f.title} [${sourceTag}]`);
      lines.push(`- Component: \`${f.component}\` | Category: \`${f.category}\` | Severity: \`${f.severity}\``);
      if (f.branch) lines.push(`- Branch: \`${f.branch}\``);
      if (f.exploitScript) lines.push(`- Exploit script: \`${f.exploitScript}\``);
      if (f.prUrl) lines.push(`- PR: ${f.prUrl}`);
      lines.push('');
      lines.push('| Gate | Status |');
      lines.push('|---|---|');
      lines.push(`| Tirion execution | ${ev.tirionLabel} |`);
      lines.push(`| Source diff | ${ev.sourceDiffLabel} |`);
      lines.push(`| Unit tests | ${ev.unitTestsLabel} |`);
      lines.push(`| SonarQube | ${ev.sonarLabel} (${ev.sonarDetail}) |`);
      lines.push(`| Exploit replay | ${ev.exploitReplayLabel} |`);
      lines.push(`| Final result | ${ev.finalResult} |`);
      lines.push('');
    }
  }

  lines.push('## Honest Notes & What Went Wrong');
  if (ctx.failures.length > 0) {
    for (const failure of ctx.failures) {
      lines.push(`- ${failure}`);
    }
  } else {
    lines.push('- No verification or execution failures recorded.');
  }
  lines.push('');

  return lines.join('\n');
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function statusTone(label: string): 'ok' | 'warn' | 'fail' | 'muted' {
  const upper = label.toUpperCase();
  if (upper.includes('FIXED_VERIFIED') || upper === 'PASSED' || upper === 'BLOCKED' || upper === 'APPLIED' || upper === 'PRESENT') {
    return 'ok';
  }
  if (upper.includes('NEEDS_HUMAN') || upper === 'FAILED' || upper === 'STILL EXPLOITABLE' || upper === 'ERROR' || upper === 'REFUSED') {
    return 'fail';
  }
  if (upper === 'UNAVAILABLE' || upper === 'ALREADY FIXED' || upper === 'NO CHANGES') {
    return 'warn';
  }
  return 'muted';
}

export function buildHtmlReport(state: LedgerState, runLogPath?: string): string {
  const ctx = buildReportContext(state, runLogPath);
  const o = ctx.overview;

  const cards = [
    { label: 'Total Discovered', value: o.totalDiscovered },
    { label: 'Seeded / Independent', value: `${o.seededCount} / ${o.independentCount}` },
    { label: 'Approved for Fix', value: o.approvedForFixing },
    { label: 'Fix Attempts', value: o.fixAttemptsCompleted },
    { label: 'With Source Diff', value: o.fixesWithSourceChanges },
    { label: 'No Changes Needed', value: o.noSourceChangesNecessary },
    { label: 'Exploits Blocked', value: o.exploitsBlocked },
    { label: 'Fully Verified (FIXED_VERIFIED)', value: o.fullyVerifiedFixes },
    { label: 'Needs Human Review', value: o.needsHumanReview },
    { label: 'Refused (Safety)', value: o.refusedForSafety },
  ];

  const cardsHtml = cards
    .map(
      (c) =>
        `<div class="card"><div class="card-label">${escapeHtml(c.label)}</div><div class="card-value">${escapeHtml(String(c.value))}</div></div>`
    )
    .join('\n');

  const findingsHtml = ctx.evidences
    .map((ev) => {
      const f = ev.finding;
      const sourceBadge = ev.isSeeded
        ? '<span class="badge badge-warn">SEEDED TEST</span>'
        : `<span class="badge badge-muted">${escapeHtml(f.source || 'red-team')}</span>`;
      const finalTone = statusTone(ev.finalResult);

      const gates: Array<[string, string]> = [
        ['Tirion execution', ev.tirionLabel],
        ['Source diff', ev.sourceDiffLabel],
        ['Unit tests', ev.unitTestsLabel],
        ['SonarQube', `${ev.sonarLabel} — ${ev.sonarDetail}`],
        ['Exploit replay', ev.exploitReplayLabel],
        ['Final result', ev.finalResult],
      ];

      const gateRows = gates
        .map(([gate, status]) => {
          const tone = statusTone(status.split(' — ')[0]);
          return `<tr><td>${escapeHtml(gate)}</td><td><span class="pill pill-${tone}">${escapeHtml(status)}</span></td></tr>`;
        })
        .join('\n');

      const links: string[] = [];
      if (ctx.runLogPath) {
        links.push(`<a href="../runs/${escapeHtml(path.basename(ctx.runLogPath))}">Run Log</a>`);
      }
      if (f.exploitScript) {
        links.push(`<a href="../${escapeHtml(f.exploitScript)}">Exploit Script (${escapeHtml(f.exploitScript)})</a>`);
      }
      if (f.branch) {
        links.push(`<span class="meta-chip">Branch: <code>${escapeHtml(f.branch)}</code></span>`);
      }
      if (f.prUrl) {
        links.push(`<span class="meta-chip">PR: ${escapeHtml(f.prUrl)}</span>`);
      }

      return `
      <section class="panel finding-card">
        <div class="finding-header">
          <div>
            <div class="finding-title">${escapeHtml(f.id)}: ${escapeHtml(f.title)}</div>
            <div class="finding-meta">
              ${sourceBadge}
              <span>Component: <code>${escapeHtml(f.component)}</code></span>
              <span>Category: <code>${escapeHtml(f.category)}</code></span>
              <span>Severity: <code>${escapeHtml(f.severity)}</code></span>
            </div>
          </div>
          <span class="pill pill-${finalTone}">${escapeHtml(ev.finalResult)}</span>
        </div>
        <p class="finding-desc">${escapeHtml(f.description)}</p>
        <table>
          <thead><tr><th>Verification Gate</th><th>Status</th></tr></thead>
          <tbody>${gateRows}</tbody>
        </table>
        ${links.length > 0 ? `<div class="links-row">${links.join('')}</div>` : ''}
      </section>`;
    })
    .join('\n');

  const failuresHtml =
    ctx.failures.length > 0
      ? `<ul>${ctx.failures.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>`
      : '<p class="muted">No verification or execution failures recorded.</p>';

  const timelineHtml = ctx.timeline
    .map(
      (t) =>
        `<tr><td><code>${escapeHtml(t.timestamp)}</code></td><td><code>${escapeHtml(t.step)}</code></td><td>${escapeHtml(t.detail)}</td></tr>`
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>RedBlue Night Shift — Morning Report (${escapeHtml(state.runId)})</title>
  <style>
    :root {
      --bg: #0b0f14;
      --surface: #11161d;
      --border: #1f2937;
      --text: #e5e7eb;
      --muted: #9ca3af;
      --ok: #34d399;
      --warn: #fbbf24;
      --fail: #f87171;
      --accent: #93c5fd;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 2rem 1.25rem 4rem;
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      line-height: 1.5;
    }
    .container { max-width: 1080px; margin: 0 auto; }
    header {
      border-bottom: 1px solid var(--border);
      padding-bottom: 1rem;
      margin-bottom: 1.5rem;
    }
    h1 { margin: 0 0 0.35rem; font-size: 1.5rem; font-weight: 600; letter-spacing: -0.01em; }
    h2 { margin: 0 0 0.75rem; font-size: 1.05rem; font-weight: 600; color: var(--text); }
    .submeta { display: flex; flex-wrap: wrap; gap: 1rem; font-size: 0.85rem; color: var(--muted); }
    .panel {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 1.15rem 1.25rem;
      margin-bottom: 1.25rem;
    }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(185px, 1fr));
      gap: 0.75rem;
      margin-bottom: 1.5rem;
    }
    .card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 0.85rem 1rem;
    }
    .card-label { font-size: 0.78rem; color: var(--muted); margin-bottom: 0.25rem; }
    .card-value { font-size: 1.15rem; font-weight: 600; }
    .finding-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 1rem; }
    .finding-title { font-size: 1.02rem; font-weight: 600; margin-bottom: 0.35rem; }
    .finding-meta { display: flex; flex-wrap: wrap; gap: 0.75rem; font-size: 0.82rem; color: var(--muted); align-items: center; }
    .finding-desc { font-size: 0.9rem; color: var(--muted); margin: 0.75rem 0 1rem; }
    table { width: 100%; border-collapse: collapse; font-size: 0.86rem; }
    th, td { text-align: left; padding: 0.5rem 0.65rem; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 500; font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.03em; }
    code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.83em; }
    .pill, .badge {
      display: inline-block;
      padding: 0.15rem 0.5rem;
      border-radius: 4px;
      font-size: 0.76rem;
      font-weight: 600;
      border: 1px solid var(--border);
    }
    .pill-ok { color: var(--ok); border-color: rgba(52, 211, 153, 0.3); }
    .pill-warn, .badge-warn { color: var(--warn); border-color: rgba(251, 191, 36, 0.3); }
    .pill-fail { color: var(--fail); border-color: rgba(248, 113, 113, 0.3); }
    .pill-muted, .badge-muted { color: var(--muted); }
    .links-row { display: flex; flex-wrap: wrap; gap: 1rem; margin-top: 0.9rem; font-size: 0.83rem; }
    a { color: var(--accent); text-decoration: none; }
    a:hover { text-decoration: underline; }
    .meta-chip { color: var(--muted); }
    .muted { color: var(--muted); }
    ul { margin: 0.25rem 0 0; padding-left: 1.2rem; font-size: 0.88rem; }
    li { margin-bottom: 0.35rem; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>RedBlue Night Shift — Morning Report</h1>
      <div class="submeta">
        <span>Run ID: <code>${escapeHtml(state.runId)}</code></span>
        <span>Generated: <code>${escapeHtml(new Date().toISOString())}</code></span>
        <span>Tokens Used: <strong>${escapeHtml(ctx.tokensDisplay)}</strong></span>
        <span>SonarQube: <strong>${escapeHtml(ctx.sonarSummary)}</strong></span>
        <span>Crashes &amp; Resumes: <strong>${state.crashesDetected}</strong></span>
      </div>
    </header>

    <section class="panel">
      <h2>Executive Summary</h2>
      <p class="finding-desc" style="margin:0">
        Discovered <strong>${o.totalDiscovered}</strong> finding(s) (${o.seededCount} seeded-test, ${o.independentCount} independent).
        Completed <strong>${o.fixAttemptsCompleted}</strong> fix attempt(s);
        <strong>${o.fullyVerifiedFixes}</strong> reached <code>FIXED_VERIFIED</code>,
        <strong>${o.needsHumanReview}</strong> require human review, and
        <strong>${o.refusedForSafety}</strong> were refused for safety reasons.
      </p>
    </section>

    <div class="grid">
      ${cardsHtml}
    </div>

    ${findingsHtml}

    <section class="panel">
      <h2>Error Details &amp; Actionable Next Steps</h2>
      ${failuresHtml}
    </section>

    <section class="panel">
      <h2>Execution Timeline</h2>
      <table>
        <thead><tr><th>Timestamp</th><th>Step</th><th>Result</th></tr></thead>
        <tbody>${timelineHtml}</tbody>
      </table>
    </section>
  </div>
</body>
</html>`;
}

export async function runReporterAgent(state: LedgerState, config: NightShiftConfig): Promise<LedgerState> {
  if (!fs.existsSync(REPORTS_DIR)) {
    fs.mkdirSync(REPORTS_DIR, { recursive: true });
  }

  const day = new Date().toISOString().slice(0, 10);
  const md = buildMarkdownReport(state);
  const html = buildHtmlReport(state);

  const mdPath = path.join(REPORTS_DIR, `${day}.md`);
  const htmlPath = path.join(REPORTS_DIR, `${day}.html`);
  fs.writeFileSync(mdPath, md, 'utf8');
  fs.writeFileSync(htmlPath, html, 'utf8');

  logStep('REPORTER', 'DONE', `Wrote morning report to ${mdPath} and ${htmlPath}`);

  if (config.discordWebhookUrl) {
    await fetch(config.discordWebhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: md.slice(0, 1900) }),
    });
    logStep('REPORTER', 'WEBHOOK', 'Posted morning report to Discord');
  }

  if (config.telegramBotToken && config.telegramChatId) {
    const res = await fetch(`https://api.telegram.org/bot${config.telegramBotToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: config.telegramChatId,
        text: md.slice(0, 4000),
      }),
    });
    if (!res.ok) {
      const errText = await res.text();
      logStep('REPORTER', 'TELEGRAM_ERROR', `Telegram API failed (${res.status}): ${errText}`);
    } else {
      logStep('REPORTER', 'TELEGRAM', 'Posted morning report to Telegram');
    }
  }

  return markStepCompleted(state, 'GLOBAL', 'REPORT', mdPath);
}
