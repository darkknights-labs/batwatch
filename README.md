# RedBlue Night Shift (`redblue-night-shift`)

An autonomous overnight Red/Blue security testing and automated code-remediation pipeline built with **Future AGI Omega** and **Sonar Tirion CLI**. It maps a target application, discovers vulnerabilities, generates remediation plans, applies minimal code fixes with **Tirion**, verifies patches, and writes morning reports in Markdown and HTML.

---

## System Architecture

The orchestrator ([`src/index.ts`](src/index.ts)) runs a sequential, crash-resilient multi-agent pipeline inside the Omega runtime ([`src/omegaRuntime.ts`](src/omegaRuntime.ts)), backed by a persistent state ledger ([`src/ledger.ts`](src/ledger.ts)) and structured run logs ([`src/logger.ts`](src/logger.ts)).

```text
+-------------------+     +-------------------+     +-------------------+
|   Recon Agent     | --> |  Attacker Agent   | --> |   Triage Agent    |
|(src/agents/recon) |     |(src/agents/attacker)    |(src/agents/triage)|
+-------------------+     +-------------------+     +-------------------+
                                                              |
                                                              v
+-------------------+     +-------------------+     +-----------------------+
|  Reporter Agent   | <-- |  Verifier Agent   | <-- | Remediation Architect |
|(src/agents/reporter)    |(src/agents/verifier)    |(remediationArchitect) |
+-------------------+     +-------------------+     +-----------------------+
        ^                           ^                         |
        |                           |                         v
        |                           +-------------- +-------------------+
        |                                           |    Fixer Agent    |
        +--- Optional: Log Analyst,                 | (src/agents/fixer)|
             Dead Code Hunter, Supervisor           |   [Tirion CLI]    |
                                                    +-------------------+
```

---

## What Each Agent Does

### Core Agents

1. **Recon Agent (`src/agents/recon.ts`)**
   Maps the target application's reachable surface, endpoints, and structure, writing the result to `recon.json`.
2. **Attacker Agent (`src/agents/attacker.ts`)**
   Runs sandboxed security checks against the target URL and records discovered findings with replayable verification/exploit scripts in `exploits/`.
3. **Triage Agent (`src/agents/triage.ts`)**
   Sorts findings by severity (`CRITICAL` → `LOW`) and evaluates each finding for automated fixing. High-risk areas (`auth`, `payment`, `billing`, `migration`, `jwt`, `crypto`) are currently **auto-approved by default** (human review skipped).
4. **Remediation Architect (`src/agents/remediationArchitect.ts`)**
   Reads affected source files from `TARGET_REPO_PATH` and generates structured remediation proposals under `reports/remediation/` (root cause, recommended fix, complexity analysis, regression tests, rollback plan, and acceptance criteria).
5. **Fixer Agent (`src/agents/fixer.ts`)**
   For each `APPROVED` finding, prepares a fix branch (`fix/<finding-id>`) and invokes **Tirion CLI** (`TIRION_BIN --prompt ...`) in `TARGET_REPO_PATH` to generate minimal, safe patches. In `DRY_RUN=true` mode, this step is simulated.
6. **Verifier Agent (`src/agents/verifier.ts`)**
   Verifies each applied fix by running unit tests, checking the SonarQube quality gate, and replaying the exploit script (expecting `FAIL_BLOCKED`). On pass, it opens a GitHub PR via `gh pr create` (never auto-merged). If checks still fail after a retry, the finding is currently allowed by default (`AUTO_APPROVED`).
7. **Reporter Agent (`src/agents/reporter.ts`)**
   Writes the morning summary report to `reports/YYYY-MM-DD.md` and `reports/YYYY-MM-DD.html`, and optionally sends notifications to Discord or Telegram webhooks.

### Optional Feature-Flagged Agents

Enable these in `.env`:

- **Supervisor (`SUPERVISOR=true`, `src/agents/supervisor.ts`)**: Enforces per-night token (`MAX_TOKENS_PER_NIGHT`) and duration (`MAX_DURATION_MS`) budget caps.
- **Log Analyst (`LOG_ANALYST=true`, `src/agents/logAnalyst.ts`)**: Analyzes runtime logs for anomalies.
- **Dead Code Hunter (`DEAD_CODE=true`, `src/agents/deadCodeHunter.ts`)**: Identifies unused or dead code in the target repository.

---

## Setup

### 1. Install Dependencies (Omega + TypeScript)

Requires **Node.js `>= 22.18.0`**. In the repo root:

```powershell
npm install
```

This installs `@future-agi/omega-core`, `@future-agi/omega-memory`, and `@future-agi/omega-sdk`.

### 2. Install Tirion CLI (for real fixes)

On Windows PowerShell:

```powershell
$installer = (iwr -UseBasicParsing -ErrorAction Stop 'https://raw.githubusercontent.com/tirioncode/tirion/main/install.ps1').Content; & ([scriptblock]::Create([string] $installer))
```

Restart your terminal (or refresh `PATH`), then verify:

```powershell
tirion --version
tirion doctor
tirion auth login
```

### 3. Configure `.env`

Copy `.env.example` to **`.env`** (note: `dotenv/config` loads `.env`, **not** `.env.local`):

```powershell
Copy-Item .env.example .env
```

Key variables:

- `TARGET_URL` / `ALLOWED_ORIGINS`: Target application URL and allowlist.
- `TARGET_REPO_PATH`: Local path to the target repository to patch.
- `TIRION_BIN`: `tirion` (or full path, e.g. `C:\Users\<you>\AppData\Local\Programs\Tirion\tirion.exe`).
- `DRY_RUN`: `true` (default) simulates Tirion fixes and PRs; set `false` for real fixes.
- `SONAR_HOST_URL`, `SONAR_PROJECT_KEY`, `SONAR_TOKEN`: SonarQube Cloud configuration.
- `MAX_TOKENS_PER_NIGHT`, `MAX_DURATION_MS`: Overnight budget caps.
- `USE_DOCKER_SANDBOX`: Set to `true` to auto-run `docker compose up -d` / `down` around each cycle.
- `DISCORD_WEBHOOK_URL`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`: Optional report webhooks.

---

## How to Run

### 1. Build TypeScript (required before `npm start`)

```powershell
npm run build
```

### 2. Run a Single Cycle

```powershell
npm start
```

Optional CLI flags (passed after `--`):

- `--reset`: Clear `state/ledger.json` and start a fresh run.
- `--dry-run`: Force simulated mode even if `DRY_RUN=false` in `.env`.
- `--seed-test`: Run with seeded test findings.
- `--sandbox`: Target the local sandbox (`http://localhost:3000`).
- `--max-findings <n>`: Cap the number of findings processed.

### 3. Run 6-Hour Overnight Mode

```powershell
npm run start:long
```

Or on Windows using the helper script (runs `start:long --reset`):

```powershell
.\scripts\start-nightshift.ps1
```

Overnight mode runs one cycle every 30 minutes for 6 hours total (~12 cycles).

### 4. Run Tests

```powershell
npm test
```

### 5. View Logs & Reports

- **Per-cycle logs**: `runs/run-<runId>.log`
- **Morning reports**: `reports/YYYY-MM-DD.md` and `reports/YYYY-MM-DD.html`
- **Remediation proposals**: `reports/remediation/`
- **State ledger**: `state/ledger.json` (uses Windows-safe retry/fallback on `EPERM`/`EBUSY`)
