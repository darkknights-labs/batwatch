import fs from 'node:fs';
import path from 'node:path';
import { NightShiftConfig } from '../config.js';
import { LedgerState, markStepCompleted } from '../ledger.js';
import { logStep } from '../logger.js';

const REPORTS_DIR = path.resolve(process.cwd(), 'reports');

export function buildMarkdownReport(state: LedgerState): string {
  const fixed = state.findings.filter((f) => f.status === 'FIXED');
  const refused = state.findings.filter((f) => f.status === 'REFUSED');
  const needsHuman = state.findings.filter((f) => f.status === 'NEEDS_HUMAN');

  const lines = [
    '# RedBlue Night Shift — Morning Report',
    `Generated: ${new Date().toISOString()}`,
    `Run ID: ${state.runId}`,
    `SonarQube Quality Gate: ${state.sonarGateStatus}`,
    `Crashes & Resumes Detected: ${state.crashesDetected}`,
    '',
    '## Summary',
    `- Findings fixed (exploits now FAIL_BLOCKED): ${fixed.length}`,
    `- Refused (high-risk, human review): ${refused.length}`,
    `- Needs you (failed verification): ${needsHuman.length}`,
    '',
    '## Needs You (PRs & Manual Review)',
    ...fixed.map((f) => `- [PR] [${f.source || 'red-team'}] ${f.id}: ${f.title} -> ${f.prUrl}`),
    ...needsHuman.map((f) => `- [NEEDS HUMAN] [${f.source || 'red-team'}] ${f.id}: ${f.title}`),
    '',
    '## Refused Items',
    ...refused.map((f) => `- ${f.id} (${f.component}): ${f.triageReason}`),
    '',
    '## Honest Notes & What Went Wrong',
    ...(state.notes.length > 0 ? state.notes.map((n) => `- ${n}`) : ['- No unexpected failures recorded.']),
    '',
  ];

  return lines.join('\n');
}

export function buildHtmlReport(markdown: string): string {
  const escaped = markdown
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8"><title>RedBlue Night Shift Report</title>',
    '<style>body{font-family:system-ui,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;background:#0f172a;color:#e2e8f0}pre{white-space:pre-wrap;background:#1e293b;padding:1.5rem;border-radius:8px}</style>',
    '</head><body><h1>RedBlue Night Shift — Morning Report</h1>',
    `<pre>${escaped}</pre></body></html>`,
  ].join('\n');
}

export async function runReporterAgent(state: LedgerState, config: NightShiftConfig): Promise<LedgerState> {
  if (!fs.existsSync(REPORTS_DIR)) {
    fs.mkdirSync(REPORTS_DIR, { recursive: true });
  }

  const day = new Date().toISOString().slice(0, 10);
  const md = buildMarkdownReport(state);
  const html = buildHtmlReport(md);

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

  return markStepCompleted(state, 'GLOBAL', 'REPORT', mdPath);
}
