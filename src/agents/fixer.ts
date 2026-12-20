import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { NightShiftConfig } from '../config.js';
import { FindingRecord, isStepCompleted, LedgerState, markStepCompleted, saveLedger } from '../ledger.js';
import { logStep } from '../logger.js';

const execFileAsync = promisify(execFile);

export function buildTirionPrompt(finding: FindingRecord): string {
  return [
    `Fix security finding ${finding.id} (${finding.category}, ${finding.severity}) in ${finding.component}.`,
    `Title: ${finding.title}`,
    `Details: ${finding.description}`,
    `Verification script: ${finding.exploitScript || 'N/A'}`,
    'Keep the patch minimal, safe, and ensure unit tests and SonarQube checks pass.',
  ].join(' ');
}

export async function runFixerAgent(state: LedgerState, config: NightShiftConfig): Promise<LedgerState> {
  let current = state;

  for (const finding of current.findings) {
    if (finding.triageDecision !== 'APPROVED') {
      continue;
    }

    if (isStepCompleted(current, finding.id, 'FIX')) {
      logStep('FIXER', 'RESUME', `resumed finding ${finding.id} at step 4 of 6 (FIX already completed)`);
      continue;
    }

    const branch = `fix/${finding.id.toLowerCase()}`;
    finding.branch = branch;

    if (config.dryRun) {
      logStep('FIXER', 'DRY_RUN', `Simulated git worktree ${branch} + tirion --prompt for ${finding.id}`);
    } else {
      const prompt = buildTirionPrompt(finding);
      await execFileAsync(config.tirionBin, ['--prompt', prompt], { timeout: 120000, windowsHide: true });
      logStep('FIXER', 'TIRION_APPLIED', `Applied Tirion fix on branch ${branch} for ${finding.id}`);
    }

    current = saveLedger(current);
    current = markStepCompleted(current, finding.id, 'FIX', branch);
  }

  return current;
}
