# Operations & Runbook

Practical guide for configuring, running, and troubleshooting `redblue-night-shift`.

---

## CLI Flags

| Flag | Effect |
| --- | --- |
| `--dry-run` | Forces dry-run mode on regardless of `DRY_RUN` in `.env`. |
| `--sandbox` | Targets `http://localhost:3000`, uses the current directory as `targetRepoPath`, and sets `dryRun` to `false` (unless `--dry-run` is also passed). |
| `--seed-test` | Runs in seeded-test mode for verifying pipeline behavior. |
| `--max-findings <N>` / `--max-findings=<N>` | Limits the number of findings triaged/processed in a cycle. |
| `--reset` | Resets `state/ledger.json` to a fresh initial state before starting. |
| `--long-run` | Runs repeated cycles for up to 6 hours with a 30-minute cooldown between cycles. |

---

## Common Commands

```bash
# Install dependencies
npm install

# Compile TypeScript to dist/
npm run build

# Run unit tests
npm test

# Run a single cycle
npm start

# Run a single dry-run cycle with a fresh ledger
node dist/index.js --reset --dry-run

# Run overnight 6-hour mode
npm run start:long
```

---

## Key Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `TARGET_URL` | `http://localhost:3000` | Target application URL. |
| `ALLOWED_ORIGINS` | `http://localhost:3000` | Comma-separated allowlist of permitted target origins. |
| `TARGET_REPO_PATH` | `process.cwd()` | Local path to the target repository. |
| `DRY_RUN` | `true` (unless `DRY_RUN=false`) | Prevents repository writes when enabled. |
| `USE_DOCKER_SANDBOX` | `false` | Runs `docker compose up -d` / `down` around each cycle when `true`. |
| `TIRION_BIN` / `TIRION_PATH` | `tirion` | Path or binary name for the Tirion CLI. |
| `SONAR_HOST_URL` | `https://sonarcloud.io` | SonarQube host URL. |
| `SONAR_PROJECT_KEY` | `redblue-night-shift` | SonarQube project key. |
| `SONAR_TOKEN` | _(empty)_ | SonarQube authentication token. |
| `SUPERVISOR` | `false` | Enables token/duration budget checks. |
| `LOG_ANALYST` | `false` | Enables the Log Analyst agent. |
| `DEAD_CODE` | `false` | Enables the Dead Code Hunter agent. |
| `MAX_TOKENS_PER_NIGHT` | `200000` | Token cap enforced by Supervisor. |
| `MAX_DURATION_MS` | `21600000` | Duration cap (ms) enforced by Supervisor. |
| `DISCORD_WEBHOOK_URL` | _(empty)_ | Optional Discord webhook for morning reports. |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | _(empty)_ | Optional Telegram notification settings. |

---

## Crash Recovery & Logs

- **State**: Stored in `state/ledger.json`. Restarting `npm start` automatically resumes from the last completed step and increments `crashesDetected`.
- **Run logs**: Stored in `runs/run-*.log`.
- **Reports**: Stored in `reports/`.
- **PowerShell helper**: `scripts/start-nightshift.ps1`.
- **Emergency stop**: `scripts/pull-the-plug.sh`.
