const isTestRun = process.env.NODE_ENV === 'test';
if (!isTestRun) {
  require('dotenv').config();
}

const shouldUseSSL = (process.env.DB_SSL || '').toLowerCase() === 'true';
const allowUnauthorized =
  (process.env.DB_SSL_REJECT_UNAUTHORIZED || '').toLowerCase() !== 'false';

/**
 * Test migrations read only TEST_DB_* and refuse non-test databases.
 * Keep the rules in sync with config/testDatabaseConfig.ts.
 */
const resolveTestConfig = () => {
  const read = (key) => String(process.env[key] || '').trim();
  const database = read('TEST_DB_NAME');
  const host = read('TEST_DB_HOST');
  const username = read('TEST_DB_USER');
  if (!database || !host || !username) {
    throw new Error('Refusing to migrate: TEST_DB_NAME, TEST_DB_HOST and TEST_DB_USER must be set');
  }
  if (!/(^|[_-])test([_-]|$)/i.test(database)) {
    throw new Error(`Refusing to migrate: TEST_DB_NAME "${database}" is not a test database name`);
  }
  const local = ['localhost', '127.0.0.1', '::1'].includes(host.toLowerCase());
  if (!local && read('TEST_DB_ALLOW_REMOTE').toLowerCase() !== 'true') {
    throw new Error(`Refusing to migrate: TEST_DB_HOST "${host}" is not local`);
  }
  return {
    username,
    password: read('TEST_DB_PASSWORD'),
    database,
    host,
    port: parseInt(read('TEST_DB_PORT') || '5432', 10),
    dialect: 'postgres',
    dialectOptions:
      read('TEST_DB_SSL').toLowerCase() === 'true'
        ? { ssl: { require: true, rejectUnauthorized: allowUnauthorized } }
        : {}
  };
};

module.exports = {
  development: {
    username: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'chairbord_solar',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    dialect: 'postgres',
    dialectOptions: shouldUseSSL
      ? {
          ssl: {
            require: true,
            rejectUnauthorized: allowUnauthorized
          }
        }
      : {}
  },
  get test() {
    return resolveTestConfig();
  },
  production: {
    username: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'chairbord_solar',
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '5432', 10),
    dialect: 'postgres',
    dialectOptions: shouldUseSSL
      ? {
          ssl: {
            require: true,
            rejectUnauthorized: allowUnauthorized
          }
        }
      : {}
  }
};

