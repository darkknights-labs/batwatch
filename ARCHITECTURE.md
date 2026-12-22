# Architecture

`redblue-night-shift` is an autonomous Red/Blue security testing and automated code-remediation pipeline built in TypeScript (Node.js ESM). It runs against a sandboxed target application, discovers vulnerabilities, generates reproducible exploits, plans and applies minimal patches, verifies fixes, and produces morning reports.

---

## High-Level Pipeline

The orchestrator (`src/index.ts`) runs a sequential, crash-resilient multi-agent pipeline. Every core stage is wrapped in `runInOmegaRuntime()` (`src/omegaRuntime.ts`) using `@future-agi/omega-sdk` for tracing.

```mermaid
flowchart LR
    A["Recon\n(recon.ts)"] --> B["Attacker\n(attacker.ts)"]
    B --> C["Triage\n(triage.ts)"]
    C --> D["Remediation Architect\n(remediationArchitect.ts)"]
    D --> E["Fixer\n(fixer.ts)"]
    E --> F["Verifier\n(verifier.ts)"]
    F --> G["Reporter\n(reporter.ts)"]
    G -. optional .-> H["Log Analyst\n(logAnalyst.ts)"]
    G -. optional .-> I["Dead Code Hunter\n(deadCodeHunter.ts)"]
```

---

## Core Components

| File | Responsibility |
| --- | --- |
| `src/index.ts` | Entry point, CLI flag handling (`--reset`, `--long-run`, `--dry-run`, `--sandbox`, `--seed-test`, `--max-findings`), optional Docker sandbox lifecycle (`USE_DOCKER_SANDBOX=true`), and cycle orchestration. |
| `src/config.ts` | Loads environment configuration into `NightShiftConfig`, enforces target origin allowlist (`assertAllowedTarget`), and resolves the Tirion binary path while skipping stale staging paths. |
| `src/ledger.ts` | Atomic, crash-resilient JSON state store at `state/ledger.json`. Writes to a `.tmp` file and renames it atomically so partial writes cannot corrupt state. |
| `src/logger.ts` | Structured step logger writing run logs to `runs/`. |
| `src/omegaRuntime.ts` | Initializes `omegaRuntime = createOmega()` and provides `runInOmegaRuntime()` to trace each pipeline stage. |

---

## Agents

### Core Pipeline Agents

1. **Recon (`src/agents/recon.ts`)** — Maps the target application's attack surface, routes, and metadata into `recon.json`.
2. **Attacker (`src/agents/attacker.ts`)** — Probes the target for security vulnerabilities and generates reproducible exploit scripts under `exploits/`.
3. **Triage (`src/agents/triage.ts`)** — Evaluates findings, applies optional `--max-findings` limits, and marks actionable items as `APPROVED` or `REFUSED`.
4. **Remediation Architect (`src/agents/remediationArchitect.ts`)** — Designs the remediation plan before code modification.
5. **Fixer (`src/agents/fixer.ts`)** — Creates isolated fix branches (`fix/<finding-id>`) and invokes the Tirion CLI (`TIRION_BIN`) to apply minimal, safe patches. Marks unfixable or timed-out findings as `NEEDS_HUMAN`.
6. **Verifier (`src/agents/verifier.ts`)** — Validates each fix against unit tests, SonarQube quality gate checks, and exploit replay (`BLOCKED` vs. `STILL_EXPLOITABLE`).
7. **Reporter (`src/agents/reporter.ts`)** — Generates morning summary reports in `reports/` and optionally notifies Discord or Telegram webhooks.

### Optional Feature-Flagged Agents

| Agent | Env Flag | File |
| --- | --- | --- |
| Supervisor | `SUPERVISOR=true` | `src/agents/supervisor.ts` — Enforces `MAX_TOKENS_PER_NIGHT` and `MAX_DURATION_MS` budget caps. |
| Log Analyst | `LOG_ANALYST=true` | `src/agents/logAnalyst.ts` — Inspects runtime logs for anomalies. |
| Dead Code Hunter | `DEAD_CODE=true` | `src/agents/deadCodeHunter.ts` — Identifies unused or dead code. |

---

## Ledger State Model

Each finding (`FindingRecord` in `src/ledger.ts`) tracks:

- **Identity & metadata**: `id`, `title`, `category`, `severity` (`LOW` | `MEDIUM` | `HIGH` | `CRITICAL`), `source` (`red-team` | `sonar` | `seeded-test`), `component`, `description`.
- **Lifecycle status**: `OPEN` | `FIXED` | `REFUSED` | `NEEDS_HUMAN`.
- **Verification results**: `tirionStatus`, `sourceDiffStatus`, `unitTestsStatus`, `sonarStatus`, `exploitReplayStatus`.
- **Step completion map**: `completedSteps["<findingId>::<STEP>"]` where `STEP` is one of `RECON`, `ATTACK`, `TRIAGE`, `FIX`, `VERIFY`, `REPORT`.
