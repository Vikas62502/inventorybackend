const { Sequelize } = require('sequelize');

// Under ts-node, `require('../config/database')` resolves to this file before database.ts,
// so the test-database guard must live here too. Test runs never load .env.
const isTestRun = process.env.NODE_ENV === 'test';
if (!isTestRun) {
  require('dotenv').config();
}

const shouldUseSSL = (process.env.DB_SSL || '').toLowerCase() === 'true';
const allowUnauthorized =
  (process.env.DB_SSL_REJECT_UNAUTHORIZED || '').toLowerCase() !== 'false';

const createSequelize = () => {
  if (isTestRun) {
    const test = require('./database.config.js').test;
    return new Sequelize(test.database, test.username, test.password, {
      host: test.host,
      port: test.port,
      dialect: 'postgres',
      logging: false,
      pool: { max: 10, min: 0, acquire: 30000, idle: 10000 },
      dialectOptions: test.dialectOptions
    });
  }
  // Same read-replica routing as database.ts when running under ts-node.
  const topology =
    process.env.DB_READ_HOSTS && require.extensions['.ts'] ? require('./dataTopology') : null;
  const instance = new Sequelize(
    process.env.DB_NAME || 'chairbord_solar',
    process.env.DB_USER || 'postgres',
    process.env.DB_PASSWORD || '',
    {
      host: process.env.DB_HOST || 'localhost',
      port: process.env.DB_PORT || 5432,
      ...(topology
        ? topology.replicationOptions(process.env.DB_HOST || 'localhost', process.env.DB_PORT || 5432)
        : {}),
      dialect: 'postgres',
      logging: process.env.DB_LOGGING === 'true' ? console.log : false,
      pool: {
        max: 10,
        min: 0,
        acquire: 30000,
        idle: 10000
      },
      dialectOptions: shouldUseSSL
        ? {
            ssl: {
              require: true,
              rejectUnauthorized: allowUnauthorized
            }
          }
        : {}
    }
  );
  if (topology) topology.attachReplicaRouting(instance);
  return instance;
};

const sequelize = createSequelize();

// Test database connection
const testConnection = async () => {
  try {
    await sequelize.authenticate();
    console.log('✅ PostgreSQL database connected successfully');
  } catch (error) {
    console.error('❌ Database connection error:', error.message);
  }
};

if (!isTestRun) {
  testConnection();
}

module.exports = sequelize;
