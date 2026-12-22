import 'dotenv/config';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { loadConfig } from './config.js';
import { createInitialLedger, loadLedger, saveLedger } from './ledger.js';
import { logStep, setRunLogFile } from './logger.js';
import { runReconAgent } from './agents/recon.js';
import { runInOmegaRuntime } from './omegaRuntime.js';
import { runAttackerAgent } from './agents/attacker.js';
import { runTriageAgent } from './agents/triage.js';
import { runRemediationArchitectAgent } from './agents/remediationArchitect.js';
import { runFixerAgent } from './agents/fixer.js';
import { runVerifierAgent } from './agents/verifier.js';
import { runReporterAgent } from './agents/reporter.js';
import { runLogAnalystAgent } from './agents/logAnalyst.js';
import { runDeadCodeHunterAgent } from './agents/deadCodeHunter.js';
import { checkBudget } from './agents/supervisor.js';

const execFileAsync = promisify(execFile);

async function manageDockerSandbox(action: 'up' | 'down'): Promise<void> {
  if (process.env.USE_DOCKER_SANDBOX !== 'true') {
    return;
  }
  const args = action === 'up' ? ['compose', 'up', '-d'] : ['compose', 'down'];
  logStep('SANDBOX', action.toUpperCase(), `Running docker ${args.join(' ')}`);
  await execFileAsync('docker', args, { timeout: 60000, windowsHide: true });

  if (action === 'up') {
    const target = process.env.TARGET_URL || 'http://localhost:3000';
    for (let i = 0; i < 15; i += 1) {
      try {
        const res = await fetch(target);
        if (res.ok || res.status < 500) {
          logStep('SANDBOX', 'READY', `Sandbox responded at ${target}`);
          return;
        }
      } catch {
        // wait and retry
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    logStep('SANDBOX', 'TIMEOUT', `Sandbox did not respond at ${target} within 30s`);
  }
}

async function runCycle(startedAtMs: number): Promise<void> {
  const config = loadConfig();
  let state = loadLedger();
  setRunLogFile(state.runId);

  if (Object.keys(state.completedSteps).length > 0) {
    state.crashesDetected += 1;
    state = saveLedger(state);
    logStep('ORCHESTRATOR', 'RESUME', `Resumed run ${state.runId} from ledger`);
  }

  if (config.features.supervisor && !checkBudget(state, config, startedAtMs)) {
    return;
  }

  await manageDockerSandbox('up');
  try {
    state = await runInOmegaRuntime('recon', () => runReconAgent(state, config));
    state = await runInOmegaRuntime('attacker', () => runAttackerAgent(state, config));
    state = await runInOmegaRuntime('triage', () => runTriageAgent(state, config.maxFindings));
    state = await runInOmegaRuntime('remediation-architect', () => runRemediationArchitectAgent(state, config));
    state = await runInOmegaRuntime('fixer', () => runFixerAgent(state, config));
    state = await runInOmegaRuntime('verifier', () => runVerifierAgent(state, config));

    if (config.features.logAnalyst) {
      state = await runLogAnalystAgent(state);
    }
    if (config.features.deadCode) {
      state = await runDeadCodeHunterAgent(state);
    }

    await runReporterAgent(state, config);
  } finally {
    await manageDockerSandbox('down');
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main(): Promise<void> {
  if (process.argv.includes('--reset')) {
    saveLedger(createInitialLedger());
  }

  const startedAtMs = Date.now();
  const longRun = process.argv.includes('--long-run');
  const sixHoursMs = 6 * 60 * 60 * 1000;

  if (!longRun) {
    await runCycle(startedAtMs);
    return;
  }

  logStep('ORCHESTRATOR', 'LONG_RUN', 'Starting 6-hour --long-run mode');
  while (Date.now() - startedAtMs < sixHoursMs) {
    await runCycle(startedAtMs);
    saveLedger(createInitialLedger());
    await sleep(30 * 60 * 1000);
  }
}

main().catch((err) => {
  logStep('ORCHESTRATOR', 'FATAL', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});

