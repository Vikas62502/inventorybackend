export type ShutdownStep = {
  name: string;
  run: () => Promise<unknown> | unknown;
  timeoutMs: number;
};

type ShutdownLogger = {
  info: (message: string, meta?: Record<string, unknown>) => void;
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
};

export type GracefulShutdownOptions = {
  steps: ShutdownStep[];
  /** Hard cap for the whole sequence; keep it under the container stop grace period (docker stop: 10s). */
  timeoutMs: number;
  log: ShutdownLogger;
  exit?: (code: number) => void;
};

export type GracefulShutdown = {
  shutdown(signal: string): Promise<void>;
  register(target?: Pick<NodeJS.Process, 'on'>): void;
  isShuttingDown(): boolean;
};

const SIGNALS = ['SIGTERM', 'SIGINT'] as const;

const withTimeout = async (work: Promise<unknown> | unknown, timeoutMs: number): Promise<'done' | 'timeout'> => {
  let timer: NodeJS.Timeout | null = null;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), Math.max(0, timeoutMs));
    timer.unref?.();
  });
  try {
    return await Promise.race([Promise.resolve(work).then(() => 'done' as const), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
};

/**
 * Runs shutdown steps in order once; later signals are ignored while it runs.
 * Each step has its own bound and a failing or slow step does not block the next one.
 */
export const createGracefulShutdown = (options: GracefulShutdownOptions): GracefulShutdown => {
  const exit = options.exit || ((code: number) => process.exit(code));
  let inProgress: Promise<void> | null = null;

  const shutdown = (signal: string): Promise<void> => {
    if (inProgress) {
      options.log.warn('Shutdown already in progress; signal ignored', { signal });
      return inProgress;
    }
    inProgress = (async () => {
      options.log.info('Graceful shutdown started', { signal });
      const hardTimer = setTimeout(() => {
        options.log.error('Graceful shutdown timed out; forcing exit', { signal });
        exit(1);
      }, options.timeoutMs);
      hardTimer.unref?.();

      let clean = true;
      for (const step of options.steps) {
        try {
          const result = await withTimeout(step.run(), step.timeoutMs);
          if (result === 'timeout') {
            clean = false;
            options.log.warn('Shutdown step timed out', { step: step.name, timeoutMs: step.timeoutMs });
          }
        } catch (error) {
          clean = false;
          options.log.warn('Shutdown step failed', {
            step: step.name,
            error: error instanceof Error ? error.name : 'Error'
          });
        }
      }

      clearTimeout(hardTimer);
      options.log.info('Graceful shutdown complete', { signal, clean });
      exit(0);
    })();
    return inProgress;
  };

  const register = (target: Pick<NodeJS.Process, 'on'> = process): void => {
    for (const signal of SIGNALS) {
      target.on(signal, () => {
        void shutdown(signal);
      });
    }
  };

  return { shutdown, register, isShuttingDown: () => inProgress != null };
};
