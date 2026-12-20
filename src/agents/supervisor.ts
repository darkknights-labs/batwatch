import { NightShiftConfig } from '../config.js';
import { LedgerState } from '../ledger.js';
import { logStep } from '../logger.js';

export function checkBudget(state: LedgerState, config: NightShiftConfig, startedAtMs: number): boolean {
  const elapsed = Date.now() - startedAtMs;
  if (state.tokensUsed >= config.maxTokensPerNight) {
    logStep('SUPERVISOR', 'BUDGET_CAP', `Token budget reached (${state.tokensUsed}/${config.maxTokensPerNight}); stopping gracefully`);
    return false;
  }
  if (elapsed >= config.maxDurationMs) {
    logStep('SUPERVISOR', 'TIME_CAP', `Time budget reached (${elapsed}ms/${config.maxDurationMs}ms); stopping gracefully`);
    return false;
  }
  return true;
}

