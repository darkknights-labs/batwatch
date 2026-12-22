# Rules & Conventions

Guidelines for both human contributors and AI agents working in `redblue-night-shift`.

---

## 1. Code & Runtime Rules

- **TypeScript & ESM**: The project uses `"type": "module"`. Always use `.js` extensions in relative imports inside `src/` (e.g., `import { loadConfig } from './config.js'`).
- **No shell injection**: Prefer `execFile` / `execFileSync` with argument arrays over `exec` with interpolated strings.
- **Keep fixes minimal**: When patching a vulnerability, change only what is necessary to eliminate the flaw and satisfy tests and quality gates.
- **Do not weaken tests or checks**: Never skip unit tests, disable SonarQube rules, or bypass `assertAllowedTarget()` to make a run pass.

---

## 2. Ledger & Crash-Resilience Rules

- Always read and write run state through `src/ledger.ts` (`loadLedger`, `saveLedger`, `markStepCompleted`).
- Preserve atomic writes (write to `.tmp`, then `fs.renameSync`) when modifying ledger persistence.
- Check `isStepCompleted(state, findingId, step)` before re-running expensive or side-effecting steps so resumed runs remain idempotent.
- Never manually corrupt or partially edit `state/ledger.json`; use `--reset` to start a clean cycle.

---

## 3. Agent Rules

- Wrap new pipeline stages in `runInOmegaRuntime(stageName, fn)` from `src/omegaRuntime.ts`.
- Log major actions with `logStep(category, action, message)` from `src/logger.ts`.
- Respect `config.dryRun`: do not write to the target repository or push branches when `config.dryRun === true`.
- Respect `config.maxFindings` when triaging or processing findings.
- Mark unrecoverable or ambiguous fixes as `NEEDS_HUMAN` rather than silently succeeding.

---

## 4. Verification Rules

Before considering a change complete:

1. Build passes: `npm run build`
2. Tests pass: `npm test`
3. If modifying security-sensitive paths (`src/config.ts`, `src/agents/attacker.ts`, `src/agents/fixer.ts`, `src/agents/verifier.ts`), confirm allowlist enforcement and dry-run behavior remain intact.
