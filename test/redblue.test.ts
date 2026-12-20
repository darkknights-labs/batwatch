import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertAllowedTarget } from '../dist/config.js';
import { createInitialLedger, isStepCompleted, markStepCompleted, loadLedger } from '../dist/ledger.js';
import { allChecksPassed } from '../dist/agents/verifier.js';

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

test('verifier requires all three checks to pass', () => {
  assert.equal(allChecksPassed({ unitTestsPassed: true, sonarGatePassed: true, exploitBlocked: true }), true);
  assert.equal(allChecksPassed({ unitTestsPassed: true, sonarGatePassed: false, exploitBlocked: true }), false);
  assert.equal(allChecksPassed({ unitTestsPassed: true, sonarGatePassed: true, exploitBlocked: false }), false);
});
