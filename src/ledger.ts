import fs from 'node:fs';
import path from 'node:path';

export type FindingStep =
  | 'RECON'
  | 'ATTACK'
  | 'TRIAGE'
  | 'FIX'
  | 'VERIFY'
  | 'REPORT';

export interface FindingRecord {
  id: string;
  title: string;
  category: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  source?: 'red-team' | 'sonar' | 'seeded-test';
  component: string;
  description: string;
  exploitScript?: string;
  triageDecision?: 'APPROVED' | 'REFUSED';
  triageReason?: string;
  branch?: string;
  prUrl?: string;
  status: 'OPEN' | 'FIXED' | 'REFUSED' | 'NEEDS_HUMAN';
  retries: number;
  tirionStatus?: 'APPLIED' | 'FAILED' | 'ALREADY_FIXED';
  tirionDetail?: string;
  sourceDiffStatus?: 'PRESENT' | 'NO_CHANGES';
  unitTestsStatus?: 'PASSED' | 'FAILED' | 'NOT_RUN';
  unitTestsDetail?: string;
  sonarStatus?: 'PASSED' | 'FAILED' | 'UNAVAILABLE' | 'NOT_CONFIGURED';
  sonarDetail?: string;
  exploitReplayStatus?: 'BLOCKED' | 'STILL_EXPLOITABLE' | 'ERROR';
  exploitReplayDetail?: string;
}

export interface LedgerState {
  runId: string;
  startedAt: string;
  updatedAt: string;
  tokensUsed: number;
  tokensTracked?: boolean;
  completedSteps: Record<string, { completedAt: string; result?: string }>;
  findings: FindingRecord[];
  crashesDetected: number;
  sonarGateStatus: string;
  notes: string[];
}

const STATE_DIR = path.resolve(process.cwd(), 'state');
const DEFAULT_LEDGER_PATH = path.join(STATE_DIR, 'ledger.json');

export function stepKey(findingId: string, step: FindingStep): string {
  return `${findingId}::${step}`;
}

export function createInitialLedger(): LedgerState {
  return {
    runId: `run-${Date.now()}`,
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    tokensUsed: 0,
    completedSteps: {},
    findings: [],
    crashesDetected: 0,
    sonarGateStatus: 'UNKNOWN',
    notes: [],
  };
}

export function loadLedger(ledgerPath = DEFAULT_LEDGER_PATH): LedgerState {
  if (!fs.existsSync(STATE_DIR)) {
    fs.mkdirSync(STATE_DIR, { recursive: true });
  }
  if (!fs.existsSync(ledgerPath)) {
    return createInitialLedger();
  }
  const raw = fs.readFileSync(ledgerPath, 'utf8');
  return JSON.parse(raw) as LedgerState;
}

export function saveLedger(state: LedgerState, ledgerPath = DEFAULT_LEDGER_PATH): LedgerState {
  const dir = path.dirname(ledgerPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const next: LedgerState = {
    ...state,
    updatedAt: new Date().toISOString(),
  };
  const tmpPath = `${ledgerPath}.tmp`;
  const payload = JSON.stringify(next, null, 2);
  fs.writeFileSync(tmpPath, payload, 'utf8');
  let renamed = false;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      fs.renameSync(tmpPath, ledgerPath);
      renamed = true;
      break;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') {
        throw err;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * (attempt + 1));
    }
  }
  if (!renamed) {
    fs.writeFileSync(ledgerPath, payload, 'utf8');
    try {
      fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup errors on locked temp file
    }
  }
  return next;
}

export function isStepCompleted(state: LedgerState, findingId: string, step: FindingStep): boolean {
  return Boolean(state.completedSteps[stepKey(findingId, step)]);
}

export function markStepCompleted(
  state: LedgerState,
  findingId: string,
  step: FindingStep,
  result?: string,
  ledgerPath = DEFAULT_LEDGER_PATH
): LedgerState {
  const key = stepKey(findingId, step);
  const next: LedgerState = {
    ...state,
    completedSteps: {
      ...state.completedSteps,
      [key]: { completedAt: new Date().toISOString(), result },
    },
  };
  return saveLedger(next, ledgerPath);
}
