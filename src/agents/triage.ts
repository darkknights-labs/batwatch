import { FindingRecord, isStepCompleted, LedgerState, markStepCompleted, saveLedger } from '../ledger.js';
import { logStep } from '../logger.js';

const RISKY_KEYWORDS = ['auth', 'payment', 'billing', 'migration', 'jwt', 'crypto'];

const SEVERITY_RANK: Record<FindingRecord['severity'], number> = {
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
};

export function evaluateFindingRisk(finding: FindingRecord): { decision: 'APPROVED' | 'REFUSED'; reason: string } {
  const haystack = `${finding.title} ${finding.component} ${finding.category}`.toLowerCase();
  const matched = RISKY_KEYWORDS.find((kw) => haystack.includes(kw));

  if (matched) {
    return {
      decision: 'REFUSED',
      reason: `High-risk area ("${matched}"): requires human review rather than autonomous patching.`,
    };
  }

  return {
    decision: 'APPROVED',
    reason: 'Low-risk, localized change suitable for automated Tirion fix and verification.',
  };
}

export async function runTriageAgent(state: LedgerState, maxFindings?: number): Promise<LedgerState> {
  let current = state;
  current.findings.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);

  let approvedCount = 0;
  for (const finding of current.findings) {
    if (isStepCompleted(current, finding.id, 'TRIAGE')) {
      logStep('TRIAGE', 'RESUME', `resumed finding ${finding.id} at step 3 of 6 (TRIAGE already completed)`);
      if (finding.triageDecision === 'APPROVED') approvedCount += 1;
      continue;
    }

    if (maxFindings !== undefined && approvedCount >= maxFindings) {
      logStep('TRIAGE', 'DEFERRED', `${finding.id}: deferred (maxFindings=${maxFindings} reached)`);
      continue;
    }

    const { decision, reason } = evaluateFindingRisk(finding);
    finding.triageDecision = decision;
    finding.triageReason = reason;
    if (decision === 'REFUSED') {
      finding.status = 'REFUSED';
    } else {
      approvedCount += 1;
    }

    const sourceLabel = finding.source || 'red-team';
    logStep('TRIAGE', decision, `[source: ${sourceLabel}] ${finding.id}: ${reason}`);
    current = saveLedger(current);
    current = markStepCompleted(current, finding.id, 'TRIAGE', decision);
  }

  return current;
}

