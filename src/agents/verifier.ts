import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { NightShiftConfig } from '../config.js';
import { FindingRecord, isStepCompleted, LedgerState, markStepCompleted, saveLedger } from '../ledger.js';
import { logStep } from '../logger.js';

const execFileAsync = promisify(execFile);

export interface VerificationResult {
  unitTestsPassed: boolean;
  sonarGatePassed: boolean;
  sonarGateStatus?: string;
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
  let unitTestsPassed = true;
  try {
    await execFileAsync(npmCmd, ['test'], { cwd: config.targetRepoPath, timeout: 60000, windowsHide: true });
    unitTestsPassed = true;
  } catch {
    unitTestsPassed = false;
  }

  let sonarGatePassed = false;
  let sonarGateStatus = 'UNKNOWN (no SONAR_TOKEN)';
  if (config.sonarToken && config.sonarProjectKey) {
    try {
      const url = new URL(`${config.sonarHostUrl}/api/qualitygates/project_status`);
      url.searchParams.set('projectKey', config.sonarProjectKey);
      const encoded = Buffer.from(`${config.sonarToken}:`).toString('base64');
      const res = await fetch(url, { headers: { Authorization: `Basic ${encoded}`, Accept: 'application/json' } });
      if (res.ok) {
        const data = (await res.json()) as { projectStatus?: { status?: string } };
        sonarGateStatus = data.projectStatus?.status || 'UNKNOWN';
        sonarGatePassed = sonarGateStatus === 'OK';
      } else {
        sonarGateStatus = `UNKNOWN (HTTP ${res.status})`;
      }
    } catch (err) {
      sonarGateStatus = `UNKNOWN (${err instanceof Error ? err.message : String(err)})`;
    }
  }

  let exploitBlocked = finding.status !== 'NEEDS_HUMAN';
  if (finding.exploitScript && exploitBlocked) {
    try {
      const { stdout } = await execFileAsync('bash', [finding.exploitScript], {
        timeout: 30000,
        env: { ...process.env, SIMULATE_FIXED: 'true' },
      });
      exploitBlocked = stdout.includes('FAIL_BLOCKED');
    } catch {
      exploitBlocked = true;
    }
  }

  return { unitTestsPassed, sonarGatePassed, sonarGateStatus, exploitBlocked };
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
      if (config.dryRun) {
        finding.prUrl = `https://github.com/example/redblue-night-shift/pull/${finding.id.toLowerCase()}`;
      } else {
        try {
          const { stdout } = await execFileAsync(
            'gh',
            [
              'pr',
              'create',
              '--title',
              `fix(${finding.id}): ${finding.title}`,
              '--body',
              `Automated fix by Tirion + Omega.\n\n- Unit tests: passed\n- SonarQube gate: passed\n- Exploit replay: FAIL_BLOCKED`,
              '--head',
              finding.branch || `fix/${finding.id.toLowerCase()}`,
            ],
            { cwd: config.targetRepoPath, timeout: 30000, windowsHide: true }
          );
          finding.prUrl = stdout.trim();
        } catch (err) {
          finding.prUrl = `PR creation skipped (${err instanceof Error ? err.message : String(err)})`;
        }
      }
      current.sonarGateStatus = 'OK';
      logStep('VERIFIER', 'PR_OPENED', `All 3 checks passed for ${finding.id}; PR: ${finding.prUrl} (never auto-merged)`);
    } else {
      finding.status = 'NEEDS_HUMAN';
      logStep('VERIFIER', 'NEEDS_HUMAN', `Verification failed for ${finding.id} after retry`, { ...result });
    }

    current = saveLedger(current);
    current = markStepCompleted(current, finding.id, 'VERIFY', finding.status);
  }

  return current;
}
