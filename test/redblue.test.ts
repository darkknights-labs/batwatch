import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertAllowedTarget, isStaleStagingPath, parseMaxFindings } from '../dist/config.js';
import { buildRemediationProposal } from '../dist/agents/remediationArchitect.js';
import { createInitialLedger, isStepCompleted, markStepCompleted, loadLedger } from '../dist/ledger.js';
import { allChecksPassed } from '../dist/agents/verifier.js';
import { buildMarkdownReport, buildHtmlReport } from '../dist/agents/reporter.js';

test('allowlist permits http://localhost:3000 and blocks other hosts', () => {
  assert.equal(assertAllowedTarget('http://localhost:3000/api/Users'), 'http://localhost:3000/api/Users');
  assert.throws(() => assertAllowedTarget('https://example.com'), /Blocked request to disallowed host/);
  assert.throws(() => assertAllowedTarget('http://127.0.0.1:8080'), /Blocked request to disallowed host/);
});

test('ledger persists completed steps across reloads', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  const ledgerPath = path.join(tmpDir, 'ledger.json');

  let state = createInitialLedger();
  assert.equal(isStepCompleted(state, 'FIND-001', 'TRIAGE'), false);

  state = markStepCompleted(state, 'FIND-001', 'TRIAGE', 'APPROVED', ledgerPath);
  const reloaded = loadLedger(ledgerPath);
  assert.equal(isStepCompleted(reloaded, 'FIND-001', 'TRIAGE'), true);
});

test('isStaleStagingPath rejects .tirion-update\\stage paths', () => {
  assert.equal(
    isStaleStagingPath('C:\\Users\\Ziven\\AppData\\Local\\Programs\\tirion\\.tirion-update\\stage\\abc\\cli\\bin\\tirion.exe'),
    true
  );
  assert.equal(
    isStaleStagingPath('C:\\Users\\Ziven\\AppData\\Local\\Programs\\tirion\\tirion.exe'),
    false
  );
});

test('parseMaxFindings parses --max-findings flag', () => {
  assert.equal(parseMaxFindings(['node', 'index.js', '--max-findings', '1']), 1);
  assert.equal(parseMaxFindings(['node', 'index.js', '--max-findings=2']), 2);
  assert.equal(parseMaxFindings(['node', 'index.js']), undefined);
});

test('verifier requires all three checks to pass', () => {
  assert.equal(allChecksPassed({ unitTestsPassed: true, sonarGatePassed: true, sonarGateStatus: 'PASSED', exploitBlocked: true }), true);
  assert.equal(allChecksPassed({ unitTestsPassed: true, sonarGatePassed: false, sonarGateStatus: 'SKIPPED (NOT CONFIGURED)', exploitBlocked: true }), false);
  assert.equal(allChecksPassed({ unitTestsPassed: false, sonarGatePassed: true, sonarGateStatus: 'PASSED', exploitBlocked: true }), false);
  assert.equal(allChecksPassed({ unitTestsPassed: true, sonarGatePassed: true, sonarGateStatus: 'PASSED', exploitBlocked: false }), false);
});

test('reporter produces evidence-based output without misleading defaults', () => {
  const state = createInitialLedger();
  state.runId = 'run-1797914804136';
  state.findings = [
    {
      id: 'SEED-001',
      title: 'Hardcoded fallback secret',
      category: 'hardcoded-secret',
      severity: 'HIGH',
      source: 'seeded-test',
      component: 'seeded_vuln_config.ts',
      description: 'Require env var',
      status: 'NEEDS_HUMAN',
      retries: 0,
      triageDecision: 'APPROVED',
      tirionStatus: 'ALREADY_FIXED',
      sourceDiffStatus: 'NO_CHANGES',
      verification: {
        unitTestsPassed: false,
        sonarGatePassed: false,
        sonarGateStatus: 'UNAVAILABLE (NONE)',
        exploitBlocked: true,
      },
    },
    {
      id: 'SEED-002',
      title: 'SQL injection',
      category: 'sql-injection',
      severity: 'HIGH',
      source: 'seeded-test',
      component: 'seeded_vuln_query.ts',
      description: 'Use parameterized query',
      status: 'NEEDS_HUMAN',
      retries: 0,
      triageDecision: 'APPROVED',
      tirionStatus: 'APPLIED',
      sourceDiffStatus: 'PRESENT',
      verification: {
        unitTestsPassed: false,
        sonarGatePassed: false,
        sonarGateStatus: 'UNAVAILABLE (NONE)',
        exploitBlocked: true,
      },
    },
  ];
  const md = buildMarkdownReport(state);
  const html = buildHtmlReport(state);

  assert.match(md, /Tokens Used: Not tracked/);
  assert.doesNotMatch(md, /SonarQube Quality Gate: UNKNOWN/);
  assert.doesNotMatch(md, /No unexpected failures recorded/);
  assert.match(md, /Fully verified fixes \(FIXED_VERIFIED\): 0/);
  assert.match(md, /\| Tirion execution \| Already fixed \|/);
  assert.match(md, /\| Source diff \| No changes \|/);
  assert.match(md, /\| Tirion execution \| Applied \|/);
  assert.match(md, /\| Source diff \| Present \|/);
  assert.match(html, /Executive Summary/);
  assert.match(html, /SEEDED TEST/);
});

test('remediation architect generates structured proposal and handles missing source', () => {
  const proposal = buildRemediationProposal(
    {
      id: 'SEED-002',
      title: 'SQL injection via string concatenation',
      category: 'sql-injection',
      severity: 'HIGH',
      source: 'seeded-test',
      component: 'missing_file.ts',
      description: 'Concatenated SQL',
      status: 'OPEN',
      retries: 0,
    },
    process.cwd()
  );

  assert.equal(proposal.finding_id, 'SEED-002');
  assert.equal(proposal.status, 'REMEDIATION_PROPOSED');
  assert.equal(proposal.patch_basis, 'illustrative');
  assert.equal(proposal.confidence, 'LOW');
  assert.match(proposal.source_evidence, /Insufficient source context/);
  assert.match(proposal.complexity_analysis.time_after, /O\(1\)/);
  assert.ok(proposal.regression_tests.length > 0);
  assert.ok(proposal.rollback_plan.length > 0);
});
