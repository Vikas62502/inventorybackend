import { getMetaLeadAdsConfig, type MetaLeadAdsConfig } from '../../config/metaLeadAds';
import { logError, logInfo, logWarn } from '../loggerHelper';
import { getPageIdentity } from './graphClient';
import {
  describeProcessingError,
  isAuthPauseError,
  META_LEAD_WEBHOOK_DEFAULTS,
  runMetaLeadWebhookBatch,
  type MetaLeadWebhookBatchSummary,
  type MetaLeadWebhookProcessorOptions
} from './webhookLeadProcessor';

export type MetaLeadWebhookWorkerOptions = MetaLeadWebhookProcessorOptions & {
  intervalMs?: number;
  triggerDelayMs?: number;
  /** How often to re-test Page access while paused on an authentication failure. */
  authRecheckMs?: number;
  /** Cheap authenticated Graph call; resolves when credentials work again. */
  checkAuth?: (config: MetaLeadAdsConfig) => Promise<void>;
  now?: () => number;
};

export type MetaLeadWebhookAuthPauseState = {
  paused: boolean;
  /** Sanitized error kind/codes only, never messages or tokens. */
  reason: string | null;
  pausedAt: string | null;
  lastCheckedAt: string | null;
  nextCheckAt: string | null;
};

export type MetaLeadWebhookWorkerState = {
  started: boolean;
  stopping: boolean;
  running: boolean;
  intervalMs: number;
  lastRunAt: string | null;
  lastSummary: MetaLeadWebhookBatchSummary | null;
  totals: {
    runs: number;
    processed: number;
    retried: number;
    failed: number;
    ignored: number;
    released: number;
    leaseLost: number;
  };
  authPause: MetaLeadWebhookAuthPauseState;
};

export type MetaLeadWebhookStopResult = 'idle' | 'drained' | 'timeout';

export type MetaLeadWebhookWorker = {
  start(): void;
  /** Stops scheduling and waits up to timeoutMs for the in-flight event. Safe to call repeatedly. */
  stop(timeoutMs?: number): Promise<MetaLeadWebhookStopResult>;
  trigger(): void;
  runOnce(): Promise<MetaLeadWebhookBatchSummary | null>;
  isRunning(): boolean;
  getState(): MetaLeadWebhookWorkerState;
};

const DEFAULT_INTERVAL_MS = 30_000;
const DEFAULT_TRIGGER_DELAY_MS = 250;
const DEFAULT_AUTH_RECHECK_MS = 5 * 60_000;
const DEFAULT_STOP_TIMEOUT_MS = 15_000;

const defaultCheckAuth = async (config: MetaLeadAdsConfig): Promise<void> => {
  await getPageIdentity({ config });
};

const iso = (ms: number | null): string | null => (ms == null ? null : new Date(ms).toISOString());

/**
 * In-process poller over meta_webhook_events. At most one batch runs at a time per
 * process and at most one trigger timer is pending, so bursts of webhooks coalesce.
 * An authentication failure pauses claiming until a periodic Page access check succeeds.
 */
export const createMetaLeadWebhookWorker = (
  options: MetaLeadWebhookWorkerOptions = {}
): MetaLeadWebhookWorker => {
  const intervalMs = Math.max(1_000, options.intervalMs ?? DEFAULT_INTERVAL_MS);
  const triggerDelayMs = Math.max(0, options.triggerDelayMs ?? DEFAULT_TRIGGER_DELAY_MS);
  const authRecheckMs = Math.max(0, options.authRecheckMs ?? DEFAULT_AUTH_RECHECK_MS);
  const batchSize = options.batchSize ?? META_LEAD_WEBHOOK_DEFAULTS.batchSize;
  const checkAuth = options.checkAuth || defaultCheckAuth;
  const getConfig = options.getConfig || getMetaLeadAdsConfig;
  const now = options.now || Date.now;

  let started = false;
  let stopping = false;
  let running = false;
  let rerunRequested = false;
  let inFlight: Promise<MetaLeadWebhookBatchSummary | null> | null = null;
  let intervalTimer: NodeJS.Timeout | null = null;
  let triggerTimer: NodeJS.Timeout | null = null;
  let lastRunAt: number | null = null;
  let lastSummary: MetaLeadWebhookBatchSummary | null = null;
  const totals = { runs: 0, processed: 0, retried: 0, failed: 0, ignored: 0, released: 0, leaseLost: 0 };
  const pause = {
    paused: false,
    reason: null as string | null,
    pausedAt: null as number | null,
    lastCheckedAt: null as number | null,
    nextCheckAt: null as number | null
  };

  const enterPause = (reason: string): void => {
    const at = now();
    if (!pause.paused) {
      pause.paused = true;
      pause.pausedAt = at;
      logWarn('Meta leadgen webhook worker paused: Meta authentication failed', {
        reason,
        recheckMs: authRecheckMs
      });
    }
    pause.reason = reason;
    pause.nextCheckAt = at + authRecheckMs;
  };

  const leavePause = (): void => {
    logInfo('Meta leadgen webhook worker resumed: Meta authentication succeeded', {
      pausedForMs: pause.pausedAt == null ? null : now() - pause.pausedAt
    });
    pause.paused = false;
    pause.reason = null;
    pause.pausedAt = null;
    pause.nextCheckAt = null;
  };

  /** True when claiming may proceed. While paused, re-checks credentials once the recheck time is due. */
  const authReady = async (): Promise<boolean> => {
    if (!pause.paused) return true;
    if (pause.nextCheckAt != null && now() < pause.nextCheckAt) return false;
    pause.lastCheckedAt = now();
    try {
      const config = getConfig();
      if (!config.configured) {
        enterPause('graph:not_configured');
        return false;
      }
      await checkAuth(config);
      leavePause();
      return true;
    } catch (error) {
      const reason = describeProcessingError(error);
      if (!isAuthPauseError(error)) {
        logWarn('Meta leadgen webhook auth recheck failed; staying paused', { reason });
      }
      enterPause(reason);
      return false;
    }
  };

  const trigger = (): void => {
    if (stopping) return;
    if (running) {
      rerunRequested = true;
      return;
    }
    if (triggerTimer) return;
    triggerTimer = setTimeout(() => {
      triggerTimer = null;
      void runOnce();
    }, triggerDelayMs);
    triggerTimer.unref?.();
  };

  const execute = async (): Promise<MetaLeadWebhookBatchSummary | null> => {
    let summary: MetaLeadWebhookBatchSummary | null = null;
    try {
      if (!(await authReady())) return null;
      summary = await runMetaLeadWebhookBatch({ ...options, shouldStop: () => stopping });
      lastRunAt = now();
      lastSummary = summary;
      totals.runs += 1;
      totals.processed += summary.processed;
      totals.retried += summary.retried;
      totals.failed += summary.failed;
      totals.ignored += summary.ignored;
      totals.released += summary.released;
      totals.leaseLost += summary.leaseLost;
      if (summary.authFailure) enterPause(summary.authFailure);
      if (summary.claimed > 0 || summary.recovered > 0) {
        logInfo('Meta leadgen webhook batch completed', { ...summary });
      }
    } catch (error) {
      logError('Meta leadgen webhook batch failed', new Error(describeProcessingError(error)));
    }
    return summary;
  };

  const runOnce = async (): Promise<MetaLeadWebhookBatchSummary | null> => {
    if (stopping) return null;
    if (running) {
      rerunRequested = true;
      return null;
    }
    running = true;
    rerunRequested = false;
    inFlight = execute();
    let summary: MetaLeadWebhookBatchSummary | null = null;
    try {
      summary = await inFlight;
    } finally {
      running = false;
      inFlight = null;
    }
    const backlogLikely =
      summary != null && !summary.authFailure && summary.claimed >= batchSize;
    if (!stopping && !pause.paused && (rerunRequested || backlogLikely)) {
      rerunRequested = false;
      trigger();
    }
    return summary;
  };

  const start = (): void => {
    if (intervalTimer || stopping) return;
    started = true;
    intervalTimer = setInterval(() => {
      void runOnce();
    }, intervalMs);
    intervalTimer.unref?.();
    trigger();
  };

  const stop = async (timeoutMs = DEFAULT_STOP_TIMEOUT_MS): Promise<MetaLeadWebhookStopResult> => {
    stopping = true;
    if (intervalTimer) clearInterval(intervalTimer);
    if (triggerTimer) clearTimeout(triggerTimer);
    intervalTimer = null;
    triggerTimer = null;
    const current = inFlight;
    if (!current) return 'idle';
    let timer: NodeJS.Timeout | null = null;
    const timedOut = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), Math.max(0, timeoutMs));
      timer.unref?.();
    });
    const result = await Promise.race([current.then(() => 'drained' as const), timedOut]);
    if (timer) clearTimeout(timer);
    return result;
  };

  const getState = (): MetaLeadWebhookWorkerState => ({
    started,
    stopping,
    running,
    intervalMs,
    lastRunAt: iso(lastRunAt),
    lastSummary,
    totals: { ...totals },
    authPause: {
      paused: pause.paused,
      reason: pause.reason,
      pausedAt: iso(pause.pausedAt),
      lastCheckedAt: iso(pause.lastCheckedAt),
      nextCheckAt: iso(pause.nextCheckAt)
    }
  });

  return { start, stop, trigger, runOnce, isRunning: () => running, getState };
};

let defaultWorker: MetaLeadWebhookWorker | null = null;

export const isMetaLeadWebhookWorkerEnabled = (): boolean =>
  process.env.NODE_ENV !== 'test' &&
  String(process.env.META_LEAD_WEBHOOK_WORKER || '')
    .trim()
    .toLowerCase() !== 'false';

const readMs = (key: string, fallback: number, minimum: number): number => {
  const configured = Number(process.env[key] || fallback);
  return Math.max(minimum, Number.isFinite(configured) ? configured : fallback);
};

/**
 * Start the process-wide worker. Disable with META_LEAD_WEBHOOK_WORKER=false (never starts under NODE_ENV=test).
 * Poll interval: META_LEAD_WEBHOOK_POLL_MS (default 30000, minimum 5000).
 * Auth recheck while paused: META_LEAD_WEBHOOK_AUTH_RECHECK_MS (default 300000, minimum 60000).
 */
export const startMetaLeadWebhookWorker = (): MetaLeadWebhookWorker | null => {
  if (!isMetaLeadWebhookWorkerEnabled()) {
    logInfo('Meta leadgen webhook worker disabled (META_LEAD_WEBHOOK_WORKER=false or NODE_ENV=test)');
    return null;
  }
  if (defaultWorker) return defaultWorker;

  const intervalMs = readMs('META_LEAD_WEBHOOK_POLL_MS', DEFAULT_INTERVAL_MS, 5_000);
  const authRecheckMs = readMs('META_LEAD_WEBHOOK_AUTH_RECHECK_MS', DEFAULT_AUTH_RECHECK_MS, 60_000);
  defaultWorker = createMetaLeadWebhookWorker({ intervalMs, authRecheckMs });
  defaultWorker.start();
  logInfo('Meta leadgen webhook worker started', { intervalMs, authRecheckMs });
  return defaultWorker;
};

/** Stop the process-wide worker; resolves once the in-flight event finishes or the timeout passes. */
export const stopMetaLeadWebhookWorker = async (
  timeoutMs = DEFAULT_STOP_TIMEOUT_MS
): Promise<MetaLeadWebhookStopResult> => {
  if (!defaultWorker) return 'idle';
  return defaultWorker.stop(timeoutMs);
};

/** Called after webhook events are persisted or requeued; a no-op until the worker is started. */
export const notifyMetaLeadWebhookEvents = (): void => {
  defaultWorker?.trigger();
};

export const getMetaLeadWebhookWorkerStatus = (): MetaLeadWebhookWorkerState & { enabled: boolean } => {
  const enabled = isMetaLeadWebhookWorkerEnabled();
  if (defaultWorker) return { enabled, ...defaultWorker.getState() };
  return {
    enabled,
    started: false,
    stopping: false,
    running: false,
    intervalMs: readMs('META_LEAD_WEBHOOK_POLL_MS', DEFAULT_INTERVAL_MS, 5_000),
    lastRunAt: null,
    lastSummary: null,
    totals: { runs: 0, processed: 0, retried: 0, failed: 0, ignored: 0, released: 0, leaseLost: 0 },
    authPause: { paused: false, reason: null, pausedAt: null, lastCheckedAt: null, nextCheckAt: null }
  };
};
