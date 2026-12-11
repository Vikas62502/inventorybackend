/**
 * Test database settings. Test runs read only TEST_DB_* and refuse anything that is not
 * clearly a disposable test database, so they can never reach the shared or production DB.
 * Keep the rules in sync with the `test` section of config/database.config.js.
 */

export class TestDatabaseConfigError extends Error {
  constructor(message: string) {
    super(`Refusing to run tests: ${message}`);
    this.name = 'TestDatabaseConfigError';
  }
}

export type TestDatabaseSettings = {
  database: string;
  username: string;
  password: string;
  host: string;
  port: number;
  ssl: boolean;
};

const TEST_DB_NAME_PATTERN = /(^|[_-])test([_-]|$)/i;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);

const read = (env: NodeJS.ProcessEnv, key: string): string =>
  String(env[key] ?? '').trim();

export const resolveTestDatabaseSettings = (
  env: NodeJS.ProcessEnv = process.env
): TestDatabaseSettings => {
  const database = read(env, 'TEST_DB_NAME');
  const host = read(env, 'TEST_DB_HOST');
  const username = read(env, 'TEST_DB_USER');
  const portRaw = read(env, 'TEST_DB_PORT') || '5432';

  if (!database || !host || !username) {
    throw new TestDatabaseConfigError(
      'TEST_DB_NAME, TEST_DB_HOST and TEST_DB_USER must be set (see .env.test.example)'
    );
  }
  if (!TEST_DB_NAME_PATTERN.test(database)) {
    throw new TestDatabaseConfigError(
      `TEST_DB_NAME "${database}" is not a test database name (it must contain a "test" segment, e.g. inventory_test)`
    );
  }
  const allowRemote = read(env, 'TEST_DB_ALLOW_REMOTE').toLowerCase() === 'true';
  if (!LOCAL_HOSTS.has(host.toLowerCase()) && !allowRemote) {
    throw new TestDatabaseConfigError(
      `TEST_DB_HOST "${host}" is not local; set TEST_DB_ALLOW_REMOTE=true only for a dedicated CI test service`
    );
  }
  const sharedName = read(env, 'DB_NAME');
  const sharedHost = read(env, 'DB_HOST');
  if (sharedName && sharedName === database && (!sharedHost || sharedHost === host)) {
    throw new TestDatabaseConfigError('TEST_DB_NAME/TEST_DB_HOST point at the application database');
  }
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port <= 0) {
    throw new TestDatabaseConfigError('TEST_DB_PORT must be a positive integer');
  }

  return {
    database,
    username,
    password: read(env, 'TEST_DB_PASSWORD'),
    host,
    port,
    ssl: read(env, 'TEST_DB_SSL').toLowerCase() === 'true'
  };
};
