import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import sequelize from '../config/database';
import { resolveTestDatabaseSettings, TestDatabaseConfigError } from '../config/testDatabaseConfig';
import {
  getMetaLeadWebhookWorkerStatus,
  isMetaLeadWebhookWorkerEnabled,
  startMetaLeadWebhookWorker
} from '../utils/metaLeadAds/webhookLeadWorker';
import { assertConnectedToTestDatabase } from './testDatabase';

const ROOT = path.resolve(__dirname, '..');

const localTestEnv = {
  TEST_DB_NAME: 'inventory_test',
  TEST_DB_HOST: '127.0.0.1',
  TEST_DB_USER: 'inventory_test'
};

/** Loads a database module in a clean child process; no .env.test preload, no inherited TEST_DB_*. */
const loadInChild = (moduleName: string, env: Record<string, string>) =>
  spawnSync(process.execPath, ['-e', `require(${JSON.stringify(moduleName)})`], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH || '',
      SystemRoot: process.env.SystemRoot || '',
      NODE_ENV: 'test',
      ...env
    },
    encoding: 'utf8',
    timeout: 20_000
  });

describe('test database isolation', () => {
  after(async () => {
    await sequelize.close();
  });

  it('runs with NODE_ENV=test and is connected to a test database', async () => {
    assert.equal(process.env.NODE_ENV, 'test');
    assert.match(await assertConnectedToTestDatabase(), /(^|[_-])test([_-]|$)/i);
  });

  it('accepts only clearly named, local test databases', () => {
    assert.equal(resolveTestDatabaseSettings(localTestEnv).database, 'inventory_test');
    const rejected: Array<Record<string, string>> = [
      {},
      { ...localTestEnv, TEST_DB_NAME: 'cbplSolar' },
      { ...localTestEnv, TEST_DB_NAME: 'chairbord_solar' },
      { ...localTestEnv, TEST_DB_NAME: 'contest' },
      { ...localTestEnv, TEST_DB_HOST: 'db.example.rds.amazonaws.com' },
      { ...localTestEnv, DB_NAME: 'inventory_test', DB_HOST: '127.0.0.1' },
      { DB_NAME: 'cbplSolar', DB_HOST: 'db.example.com', DB_USER: 'app' }
    ];
    for (const env of rejected) {
      assert.throws(() => resolveTestDatabaseSettings(env), TestDatabaseConfigError, JSON.stringify(env));
    }
    assert.equal(
      resolveTestDatabaseSettings({
        ...localTestEnv,
        TEST_DB_HOST: 'postgres-ci',
        TEST_DB_ALLOW_REMOTE: 'true'
      }).host,
      'postgres-ci'
    );
  });

  it('refuses to connect when NODE_ENV=test points at a non-test or remote database', () => {
    const cases: Array<Record<string, string>> = [
      { ...localTestEnv, TEST_DB_NAME: 'cbplSolar' },
      { ...localTestEnv, TEST_DB_HOST: 'db.example.rds.amazonaws.com' },
      { DB_NAME: 'cbplSolar', DB_HOST: 'db.example.com', DB_USER: 'app', DB_PASSWORD: 'unused' }
    ];
    for (const moduleName of ['./config/database.js', './config/database.config.js']) {
      for (const env of cases) {
        const result =
          moduleName === './config/database.config.js'
            ? spawnSync(
                process.execPath,
                ['-e', `require(${JSON.stringify(moduleName)}).test`],
                {
                  cwd: ROOT,
                  env: { PATH: process.env.PATH || '', SystemRoot: process.env.SystemRoot || '', NODE_ENV: 'test', ...env },
                  encoding: 'utf8',
                  timeout: 20_000
                }
              )
            : loadInChild(moduleName, env);
        assert.notEqual(result.status, 0, `${moduleName} accepted ${JSON.stringify(env)}`);
        assert.match(result.stderr, /Refusing/);
      }
    }
  });

  it('never starts the webhook worker during tests', () => {
    const previous = process.env.META_LEAD_WEBHOOK_WORKER;
    process.env.META_LEAD_WEBHOOK_WORKER = 'true';
    try {
      assert.equal(isMetaLeadWebhookWorkerEnabled(), false);
      assert.equal(startMetaLeadWebhookWorker(), null);
      const status = getMetaLeadWebhookWorkerStatus();
      assert.equal(status.enabled, false);
      assert.equal(status.started, false);
    } finally {
      if (previous === undefined) delete process.env.META_LEAD_WEBHOOK_WORKER;
      else process.env.META_LEAD_WEBHOOK_WORKER = previous;
    }
  });
});
