import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { describe, it } from 'node:test';
import { createGracefulShutdown, type ShutdownStep } from '../utils/gracefulShutdown';

const silentLog = () => {
  const lines: string[] = [];
  const push = (level: string) => (message: string, meta?: Record<string, unknown>) => {
    lines.push(`${level} ${message} ${JSON.stringify(meta ?? {})}`);
  };
  return { lines, log: { info: push('info'), warn: push('warn'), error: push('error') } };
};

describe('graceful shutdown', () => {
  it('runs steps once, in order, and exits once even on repeated signals', async () => {
    const order: string[] = [];
    const exits: number[] = [];
    const { lines, log } = silentLog();
    const steps: ShutdownStep[] = ['worker', 'http', 'database'].map((name) => ({
      name,
      timeoutMs: 1000,
      run: async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        order.push(name);
      }
    }));
    const shutdown = createGracefulShutdown({ steps, timeoutMs: 5000, log, exit: (code) => exits.push(code) });

    const first = shutdown.shutdown('SIGTERM');
    const second = shutdown.shutdown('SIGINT');
    assert.equal(shutdown.isShuttingDown(), true);
    await Promise.all([first, second]);

    assert.deepEqual(order, ['worker', 'http', 'database']);
    assert.deepEqual(exits, [0]);
    assert.ok(lines.some((line) => line.includes('signal ignored')));
  });

  it('bounds a slow step and still closes the remaining resources', async () => {
    const order: string[] = [];
    const exits: number[] = [];
    const { lines, log } = silentLog();
    const shutdown = createGracefulShutdown({
      timeoutMs: 5000,
      log,
      exit: (code) => exits.push(code),
      steps: [
        { name: 'worker', timeoutMs: 50, run: () => new Promise(() => undefined) },
        {
          name: 'http',
          timeoutMs: 1000,
          run: () => {
            throw new Error('server not running');
          }
        },
        { name: 'database', timeoutMs: 1000, run: () => order.push('database') }
      ]
    });
    await shutdown.shutdown('SIGTERM');
    assert.deepEqual(order, ['database']);
    assert.deepEqual(exits, [0]);
    assert.ok(lines.some((line) => line.includes('Shutdown step timed out') && line.includes('worker')));
    assert.ok(lines.some((line) => line.includes('Shutdown step failed') && line.includes('http')));
    assert.ok(lines.every((line) => !line.includes('server not running')));
  });

  it('registers SIGTERM and SIGINT handlers that trigger a single shutdown', async () => {
    const target = new EventEmitter();
    let runs = 0;
    const exits: number[] = [];
    const shutdown = createGracefulShutdown({
      timeoutMs: 5000,
      log: silentLog().log,
      exit: (code) => exits.push(code),
      steps: [{ name: 'worker', timeoutMs: 1000, run: () => runs++ }]
    });
    shutdown.register(target as unknown as NodeJS.Process);
    target.emit('SIGTERM');
    target.emit('SIGINT');
    target.emit('SIGTERM');
    await shutdown.shutdown('SIGTERM');
    assert.equal(runs, 1);
    assert.deepEqual(exits, [0]);
  });
});
