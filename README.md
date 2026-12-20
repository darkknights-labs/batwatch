# RedBlue Night Shift (`redblue-night-shift`)

An autonomous overnight Red/Blue security testing and automated code-remediation pipeline. It runs against a sandboxed target application, discovers vulnerabilities, validates them with exploit scripts, generates minimal code fixes using **NVIDIA's `nvidia/nemotron-3.5-super-vl-120b-a12b` model** (via the Tirion CLI), verifies the patches, and delivers a morning report.

---

## System Architecture

The orchestrator (`src/index.ts`) coordinates a sequential, crash-resilient multi-agent pipeline backed by a persistent state ledger (`src/ledger.ts`) and structured run logging (`src/logger.ts`).

```text
+-------------------+     +-------------------+     +-------------------+
|   Recon Agent     | --> |  Attacker Agent   | --> |   Triage Agent    |
| (src/agents/recon)|     |(src/agents/attacker)    |(src/agents/triage)|
+-------------------+     +-------------------+     +-------------------+
                                                              |
                                                              v
+-------------------+     +-------------------+     +-------------------+
|  Reporter Agent   | <-- |  Verifier Agent   | <-- |   Fixer Agent     |
|(src/agents/reporter)    |(src/agents/verifier)    | (src/agents/fixer)|
+-------------------+     +-------------------+     | [NVIDIA Model via |
        ^                                           |    Tirion CLI]    |
        |                                           +-------------------+
        +--- Optional: Log Analyst, Dead Code Hunter, Supervisor
```

### Core Agents

1. **Recon Agent (`src/agents/recon.ts`)**
   Maps the target application's surface, endpoints, and structure (outputting `recon.json`).
2. **Attacker Agent (`src/agents/attacker.ts`)**
   Probes the target for security vulnerabilities and generates reproducible exploit/verification scripts.
3. **Triage Agent (`src/agents/triage.ts`)**
   Evaluates discovered findings and marks valid, actionable issues as `APPROVED` for remediation.
4. **Fixer Agent (`src/agents/fixer.ts`)**
   Takes `APPROVED` findings, creates an isolated fix branch (`fix/<finding-id>`), and invokes **Tirion** (`TIRION_BIN`) backed by **`nvidia/nemotron-3.5-super-vl-120b-a12b`** to generate minimal, safe code patches that satisfy unit tests and SonarQube checks. If a fix fails or times out, the finding is marked `NEEDS_HUMAN`.
5. **Verifier Agent (`src/agents/verifier.ts`)**
   Validates each applied fix against unit tests, the SonarQube quality gate, and exploit replay (`FAIL_BLOCKED` confirms the vulnerability is mitigated).
6. **Reporter Agent (`src/agents/reporter.ts`)**
   Generates the morning summary report in `reports/` and optionally dispatches notifications to Discord or Telegram webhooks.

### Optional Feature-Flagged Agents

- **Supervisor (`SUPERVISOR=true`, `src/agents/supervisor.ts`)**: Enforces per-night token (`MAX_TOKENS_PER_NIGHT`) and duration (`MAX_DURATION_MS`) budget caps.
- **Log Analyst (`LOG_ANALYST=true`, `src/agents/logAnalyst.ts`)**: Analyzes runtime logs for anomalies.
- **Dead Code Hunter (`DEAD_CODE=true`, `src/agents/deadCodeHunter.ts`)**: Identifies unused or dead code in the target repository.

---

## How It Works

1. **Crash-Resilient Ledger**: Every completed step per finding is recorded in `state/` via `src/ledger.ts`. If a run is interrupted, restarting resumes from the last completed step without duplicating work.
2. **Single Cycle vs. Overnight Mode**:
   - Standard mode (`npm start`) executes one full Red/Blue cycle.
   - Long-run mode (`npm run start:long` / `--long-run`) loops cycles over a 6-hour window with a 30-minute cooldown between cycles.
   - Pass `--reset` to clear the ledger and start fresh.
3. **Dry-Run Safety**: With `DRY_RUN=true` (default in `.env.example`), the Fixer Agent simulates branch creation and Tirion invocations without modifying the target repository.

---

## Setup & Usage

### 1. Configure Environment

Copy `.env.example` to `.env` and fill in your target, SonarQube, and Tirion/NVIDIA model settings:

```bash
cp .env.example .env
```

Key variables in `.env.example`:
- `TARGET_URL` / `ALLOWED_ORIGINS` / `TARGET_REPO_PATH`: Target application URL and local repository path.
- `TIRION_BIN`: Path or binary name for Tirion (configured to use `nvidia/nemotron-3.5-super-vl-120b-a12b` for code fixing).
- `DRY_RUN`: Set to `false` to apply real fixes.
- `SONAR_HOST_URL`, `SONAR_PROJECT_KEY`, `SONAR_TOKEN`: SonarQube Cloud configuration.
- `MAX_TOKENS_PER_NIGHT`, `MAX_DURATION_MS`: Overnight budget caps.

### 2. Start the Sandboxed Target (Optional)

```bash
docker compose up -d
```

### 3. Build, Test, and Run

```bash
# Install dependencies
npm install

# Build TypeScript
npm run build

# Run tests
npm test

# Run a single cycle
npm start

# Run 6-hour overnight mode
npm run start:long
```
