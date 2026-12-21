import { logStep } from './logger.js';

export function getAllowedTargets(): Set<string> {
  const raw = process.env.ALLOWED_ORIGINS || 'http://localhost:3000';
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  );
}

export interface NightShiftConfig {
  targetUrl: string;
  targetRepoPath: string;
  seedTest: boolean;
  sandboxMode: boolean;
  maxTokensPerNight: number;
  maxDurationMs: number;
  dryRun: boolean;
  tirionBin: string;
  sonarHostUrl: string;
  sonarProjectKey: string;
  sonarToken: string;
  features: {
    logAnalyst: boolean;
    deadCode: boolean;
    supervisor: boolean;
  };
  discordWebhookUrl: string;
  telegramBotToken: string;
  telegramChatId: string;
}

export function assertAllowedTarget(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    const msg = `Blocked invalid target URL: ${rawUrl}`;
    logStep('SECURITY', 'ALLOWLIST_BLOCK', msg);
    throw new Error(msg);
  }

  const origin = parsed.origin;
  const allowedTargets = getAllowedTargets();
  if (!allowedTargets.has(origin)) {
    const msg = `Blocked request to disallowed host "${origin}". Allowed: ${Array.from(allowedTargets).join(', ')}`;
    logStep('SECURITY', 'ALLOWLIST_BLOCK', msg);
    throw new Error(msg);
  }

  return parsed.toString();
}

export function loadConfig(): NightShiftConfig {
  const targetUrl = process.env.TARGET_URL || 'http://localhost:3000';
  assertAllowedTarget(targetUrl);

  const dryRunFlag = process.argv.includes('--dry-run');
  const seedTest = process.argv.includes('--seed-test');
  const sandboxMode = process.argv.includes('--sandbox');

  const effectiveTargetUrl = sandboxMode ? 'http://localhost:3000' : targetUrl;
  assertAllowedTarget(effectiveTargetUrl);

  return {
    targetUrl: effectiveTargetUrl,
    targetRepoPath: sandboxMode ? process.cwd() : (process.env.TARGET_REPO_PATH || process.cwd()),
    seedTest,
    sandboxMode,
    maxTokensPerNight: Number(process.env.MAX_TOKENS_PER_NIGHT || 200000),
    maxDurationMs: Number(process.env.MAX_DURATION_MS || 21600000),
    dryRun: dryRunFlag ? true : (sandboxMode ? false : process.env.DRY_RUN !== 'false'),
    tirionBin: process.env.TIRION_BIN || 'tirion',
    sonarHostUrl: process.env.SONAR_HOST_URL || 'https://sonarcloud.io',
    sonarProjectKey: process.env.SONAR_PROJECT_KEY || 'redblue-night-shift',
    sonarToken: process.env.SONAR_TOKEN || '',
    features: {
      logAnalyst: process.env.LOG_ANALYST === 'true',
      deadCode: process.env.DEAD_CODE === 'true',
      supervisor: process.env.SUPERVISOR === 'true',
    },
    discordWebhookUrl: process.env.DISCORD_WEBHOOK_URL || '',
    telegramBotToken: process.env.TELEGRAM_BOT_TOKEN || '',
    telegramChatId: process.env.TELEGRAM_CHAT_ID || '',
  };
}
