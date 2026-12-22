import { createOmega, traced } from '@future-agi/omega-sdk';
import { logStep } from './logger.js';

export const omegaRuntime = createOmega();

export async function runInOmegaRuntime<T>(
  stageName: string,
  fn: () => Promise<T>
): Promise<T> {
  const wrapped = traced(async () => {
    logStep('OMEGA', 'STAGE_START', `Running stage ${stageName} on Omega SDK runtime`);
    const result = await fn();
    logStep('OMEGA', 'STAGE_DONE', `Completed stage ${stageName} on Omega SDK runtime`);
    return result;
  });
  return wrapped();
}
