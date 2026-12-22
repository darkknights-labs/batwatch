# Security Policy

`redblue-night-shift` performs automated offensive probing and code remediation. Because it executes exploit scripts and modifies repositories, strict safety boundaries are enforced in code.

---

## Safety Controls

### 1. Target Origin Allowlist

All target URLs are validated by `assertAllowedTarget()` in `src/config.ts` against `ALLOWED_ORIGINS` (default: `http://localhost:3000`).

- Requests to any origin not listed in `ALLOWED_ORIGINS` throw immediately and log a `SECURITY / ALLOWLIST_BLOCK` event.
- Invalid URLs are rejected before any agent executes.
- **Never** add production origins to `ALLOWED_ORIGINS` in `.env`. Only run against local or isolated staging sandboxes.

### 2. Dry-Run Default

- `DRY_RUN` defaults to `true` unless explicitly set to `false` (or `--sandbox` is passed).
- Passing `--dry-run` on the CLI always forces dry-run mode on, overriding environment variables.
- In dry-run mode, the Fixer Agent does not apply destructive modifications to the target repository.

### 3. Branch Isolation

- Fixes are created on dedicated branches (`fix/<finding-id>`) rather than directly on `main` or the default branch.
- Findings that fail verification or time out are flagged as `NEEDS_HUMAN` instead of being forced through.

### 4. Executable Resolution Hygiene

- `resolveTirionExecutable()` in `src/config.ts` filters out stale staging paths matching `/.tirion-update/stage/` before invoking the Tirion CLI.
- Child processes use `execFile` / `execFileSync` (no shell string interpolation) to prevent command injection.

### 5. Budget & Runtime Caps

When `SUPERVISOR=true`, `src/agents/supervisor.ts` enforces:
- `MAX_TOKENS_PER_NIGHT` (default: `200000`)
- `MAX_DURATION_MS` (default: `21600000` / 6 hours)

---

## Secrets & Sensitive Files

- **Never commit** `.env`, API tokens (`SONAR_TOKEN`, `TELEGRAM_BOT_TOKEN`), webhook URLs (`DISCORD_WEBHOOK_URL`), or raw exploit logs containing credentials.
- Use `.env.example` as the template for required environment variables.
- Keep `state/ledger.json`, `runs/`, and `reports/` reviewed before sharing externally, as they may contain target URLs, stack traces, or vulnerability details.

---

## Authorized Use Only

Only run `redblue-night-shift` against applications and repositories you own or have explicit written permission to test.

## Reporting a Vulnerability

If you discover a security issue in `redblue-night-shift` itself, do **not** open a public issue with exploit details. Report it privately to the repository maintainers with reproduction steps and affected file paths.
