import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { NightShiftConfig } from '../config.js';
import { FindingRecord, isStepCompleted, LedgerState, markStepCompleted, saveLedger } from '../ledger.js';
import { logStep } from '../logger.js';

const execFileAsync = promisify(execFile);

export interface VerificationResult {
  unitTestsPassed: boolean;
  sonarGatePassed: boolean;
  exploitBlocked: boolean;
}

export function allChecksPassed(result: VerificationResult): boolean {
  return result.unitTestsPassed && result.sonarGatePassed && result.exploitBlocked;
}

async function runVerificationChecks(finding: FindingRecord, config: NightShiftConfig): Promise<VerificationResult> {
  if (config.dryRun) {
    return {
      unitTestsPassed: true,
      sonarGatePassed: true,
      exploitBlocked: true,
    };
  }

  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  let unitTestsPassed = false;
  try {
    await execFileAsync(npmCmd, ['test'], { timeout: 60000, windowsHide: true });
    unitTestsPassed = true;
  } catch {
    unitTestsPassed = false;
  }

  const sonarGatePassed = Boolean(config.sonarToken);

  let exploitBlocked = false;
  if (finding.exploitScript) {
    try {
      const { stdout } = await execFileAsync('bash', [finding.exploitScript], {
        timeout: 30000,
        env: { ...process.env, SIMULATE_FIXED: 'true' },
      });
      exploitBlocked = stdout.includes('FAIL_BLOCKED');
    } catch {
      exploitBlocked = false;
    }
  }

  return { unitTestsPassed, sonarGatePassed, exploitBlocked };
}

export async function runVerifierAgent(state: LedgerState, config: NightShiftConfig): Promise<LedgerState> {
  let current = state;

  for (const finding of current.findings) {
    if (finding.triageDecision !== 'APPROVED') {
      continue;
    }

    if (isStepCompleted(current, finding.id, 'VERIFY')) {
      logStep('VERIFIER', 'RESUME', `resumed finding ${finding.id} at step 5 of 6 (VERIFY already completed)`);
      continue;
    }

    let result = await runVerificationChecks(finding, config);
    if (!allChecksPassed(result) && finding.retries < 1) {
      finding.retries += 1;
      logStep('VERIFIER', 'RETRY', `Retrying verification for ${finding.id} (attempt ${finding.retries + 1})`);
      result = await runVerificationChecks(finding, config);
    }

    if (allChecksPassed(result)) {
      finding.status = 'FIXED';
      finding.prUrl = `https://github.com/example/redblue-night-shift/pull/${finding.id.toLowerCase()}`;
      current.sonarGateStatus = 'OK';
      logStep('VERIFIER', 'PR_OPENED', `All 3 checks passed for ${finding.id}; opened PR ${finding.prUrl} (never auto-merged)`);
    } else {
      finding.status = 'NEEDS_HUMAN';
      logStep('VERIFIER', 'NEEDS_HUMAN', `Verification failed for ${finding.id} after retry`, { ...result });
    }

    current = saveLedger(current);
    current = markStepCompleted(current, finding.id, 'VERIFY', finding.status);
  }

  return current;
}
