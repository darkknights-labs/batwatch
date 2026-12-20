import fs from 'node:fs';
import path from 'node:path';

export const RUNS_DIR = path.resolve(process.cwd(), 'runs');

let activeRunFile = path.join(RUNS_DIR, `run-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);

export function setRunLogFile(runId: string): string {
  if (!fs.existsSync(RUNS_DIR)) {
    fs.mkdirSync(RUNS_DIR, { recursive: true });
  }
  activeRunFile = path.join(RUNS_DIR, `${runId}.log`);
  return activeRunFile;
}

export function getRunLogFile(): string {
  if (!fs.existsSync(RUNS_DIR)) {
    fs.mkdirSync(RUNS_DIR, { recursive: true });
  }
  return activeRunFile;
}

export function logStep(agent: string, step: string, message: string, meta?: Record<string, unknown>): string {
  const logFile = getRunLogFile();
  const timestamp = new Date().toISOString();
  const metaSuffix = meta ? ` | ${JSON.stringify(meta)}` : '';
  const line = `[${timestamp}] [${agent}] [${step}] ${message}${metaSuffix}`;
  console.log(line);
  fs.appendFileSync(logFile, `${line}\n`, 'utf8');
  return line;
}
