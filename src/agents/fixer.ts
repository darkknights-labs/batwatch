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
      const startMs = Date.now();
      try {
        const { stdout, stderr } = await execFileAsync(config.tirionBin, ['--prompt', prompt], {
          cwd: config.targetRepoPath,
          timeout: 600000,
          windowsHide: true,
        });
        const durationMs = Date.now() - startMs;
        const alreadyFixed = /already\s+\*{0,2}fixed\*{0,2}|no changes were needed/i.test(stdout);
        finding.tirionStatus = alreadyFixed ? 'ALREADY_FIXED' : 'APPLIED';
        finding.tirionDetail = stdout.trim().slice(0, 300);
        finding.sourceDiffStatus = alreadyFixed ? 'NO_CHANGES' : 'PRESENT';
        logStep('FIXER', 'TIRION_APPLIED', `Applied Tirion fix for ${finding.id} in ${durationMs}ms`, {
          stdout: stdout.slice(0, 200),
          stderr: stderr.slice(0, 200),
        });
      } catch (err: unknown) {
        const durationMs = Date.now() - startMs;
        const execErr = err as { code?: number | string; stderr?: string; stdout?: string; message?: string };
        const detail = `exit=${execErr.code ?? 'unknown'} duration=${durationMs}ms`;
        finding.status = 'NEEDS_HUMAN';
        finding.tirionStatus = 'FAILED';
        finding.tirionDetail = `${detail} ${(execErr.stderr || execErr.message || '').slice(0, 200)}`.trim();
        finding.sourceDiffStatus = 'NO_CHANGES';
        current.notes.push(`${finding.id}: Tirion failed (${detail})`);
        logStep('FIXER', 'FAILED', `Tirion failed for ${finding.id}; marked NEEDS_HUMAN`, {
          detail,
          stdout: execErr.stdout || '',
          stderr: execErr.stderr || execErr.message || '',
        });
      }
    }

    current = saveLedger(current);
    current = markStepCompleted(current, finding.id, 'FIX', branch);
  }

  return current;
}
