import fs from 'node:fs';
import path from 'node:path';
import { assertAllowedTarget, NightShiftConfig } from '../config.js';
import { isStepCompleted, LedgerState, markStepCompleted } from '../ledger.js';
import { logStep } from '../logger.js';

export interface ReconMap {
  target: string;
  scannedAt: string;
  routes: string[];
  apis: string[];
  techStack: string[];
}

export async function runReconAgent(state: LedgerState, config: NightShiftConfig): Promise<LedgerState> {
  if (isStepCompleted(state, 'GLOBAL', 'RECON')) {
    logStep('RECON', 'RESUME', 'resumed GLOBAL at step 1 of 6 (RECON already completed)');
    return state;
  }

  const target = assertAllowedTarget(config.targetUrl);
  logStep('RECON', 'START', `Mapping sandbox app at ${target}`);

  const probePaths = ['/', '/health', '/docs', '/openapi.json', '/api', '/rest/products/search', '/api/Feedbacks'];
  const discoveredApis: string[] = [];
  let reachable = false;

  for (const p of probePaths) {
    try {
      const res = await fetch(new URL(p, target));
      if (res.status < 500) {
        reachable = true;
        discoveredApis.push(`${p} (${res.status})`);
      }
    } catch {
      // endpoint unreachable
    }
  }

  const recon: ReconMap = {
    target,
    scannedAt: new Date().toISOString(),
    routes: ['/', '/#/login', '/#/search', '/#/basket'],
    apis: discoveredApis.length > 0 ? discoveredApis : ['/ (unreachable)'],
    techStack: ['Node.js', 'Express', 'Python/FastAPI', reachable ? 'live-sandbox' : 'offline-sandbox'],
  };

  fs.writeFileSync(path.resolve(process.cwd(), 'recon.json'), JSON.stringify(recon, null, 2), 'utf8');
  logStep('RECON', 'DONE', `Wrote recon.json (${recon.apis.length} APIs, reachable=${reachable})`);

  return markStepCompleted(state, 'GLOBAL', 'RECON', `reachable=${reachable}`);
}

