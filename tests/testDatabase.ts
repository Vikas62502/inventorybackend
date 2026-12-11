import path from 'path';
import { randomUUID } from 'crypto';
import { QueryTypes, Sequelize } from 'sequelize';
import sequelize from '../config/database';
import AccountManager from '../models/AccountManager';
import CallingLead from '../models/CallingLead';
import Dealer from '../models/Dealer';
import User from '../models/User';

/**
 * Schema helpers for the dedicated test database (see .env.test.example).
 * Builds only what the Meta tests need: auth tables and calling_leads via model sync,
 * Meta tables via their real migration files.
 */

const META_MIGRATIONS = [
  '20261210140000-create-meta-webhook-events.js',
  '20261210223000-create-meta-lead-ads.js',
  '20261211120000-meta-webhook-event-processing.js',
  '20261211150000-meta-webhook-event-requeue-audit.js'
];

const TEST_DB_NAME_PATTERN = /(^|[_-])test([_-]|$)/i;

export const assertConnectedToTestDatabase = async (): Promise<string> => {
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Refusing to touch the database: NODE_ENV is not "test"');
  }
  const rows = await sequelize.query<{ name: string }>('SELECT current_database() AS name', {
    type: QueryTypes.SELECT
  });
  const name = rows[0]?.name || '';
  if (!TEST_DB_NAME_PATTERN.test(name)) {
    throw new Error(`Refusing to touch the database: connected to "${name}", not a test database`);
  }
  return name;
};

const runMetaMigrations = async (): Promise<void> => {
  const queryInterface = sequelize.getQueryInterface();
  await sequelize.query(
    'CREATE TABLE IF NOT EXISTS "SequelizeMeta" (name VARCHAR(255) NOT NULL PRIMARY KEY)'
  );
  const applied = new Set(
    (
      await sequelize.query<{ name: string }>('SELECT name FROM "SequelizeMeta"', {
        type: QueryTypes.SELECT
      })
    ).map((row) => row.name)
  );
  for (const file of META_MIGRATIONS) {
    if (applied.has(file)) continue;
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const migration = require(path.resolve(__dirname, '..', 'database', 'migrations', file));
    await migration.up(queryInterface, Sequelize);
    await sequelize.query('INSERT INTO "SequelizeMeta" (name) VALUES (:file) ON CONFLICT DO NOTHING', {
      replacements: { file }
    });
  }
};

let prepared: Promise<void> | null = null;

export const prepareTestDatabase = (): Promise<void> => {
  if (!prepared) {
    prepared = (async () => {
      await sequelize.authenticate();
      await assertConnectedToTestDatabase();
      await User.sync();
      await AccountManager.sync();
      await Dealer.sync();
      await CallingLead.sync();
      await runMetaMigrations();
    })();
  }
  return prepared;
};

export type TestAuthUsers = {
  prefix: string;
  adminId: string;
  agentId: string;
  hrId: string;
  dealerId: string;
};

export const seedTestAuthUsers = async (): Promise<TestAuthUsers> => {
  await prepareTestDatabase();
  const prefix = `t${randomUUID().replace(/-/g, '').slice(0, 10)}`;
  const password = 'not-a-real-password-hash';
  const admin = await User.create({
    id: randomUUID(),
    username: `${prefix}-admin`,
    password,
    name: 'Test Admin',
    role: 'admin',
    is_active: true
  } as any);
  const agent = await User.create({
    id: randomUUID(),
    username: `${prefix}-agent`,
    password,
    name: 'Test Agent',
    role: 'agent',
    is_active: true
  } as any);
  const hr = await AccountManager.create({
    id: randomUUID(),
    username: `${prefix}-hr`,
    password,
    firstName: 'Test',
    lastName: 'HR',
    email: `${prefix}-hr@example.test`,
    mobile: '9000000001',
    role: 'hr',
    isActive: true
  } as any);
  const dealer = await Dealer.create({
    id: randomUUID(),
    username: `${prefix}-dealer`,
    password,
    firstName: 'Test',
    lastName: 'Dealer',
    email: `${prefix}-dealer@example.test`,
    mobile: '9000000002',
    gender: 'Other',
    dateOfBirth: '1990-01-01',
    fatherName: 'Test',
    fatherContact: '9000000003',
    governmentIdType: 'PAN Card',
    governmentIdNumber: `${prefix}-id`,
    addressStreet: 'Test',
    addressCity: 'Test',
    addressState: 'Test',
    addressPincode: '000000',
    role: 'dealer',
    isActive: true
  } as any);
  return {
    prefix,
    adminId: admin.id,
    agentId: agent.id,
    hrId: hr.id,
    dealerId: dealer.id
  };
};

export const removeTestAuthUsers = async (users: TestAuthUsers | undefined): Promise<void> => {
  if (!users) return;
  await assertConnectedToTestDatabase();
  await User.destroy({ where: { id: [users.adminId, users.agentId] } });
  await AccountManager.destroy({ where: { id: users.hrId } });
  await Dealer.destroy({ where: { id: users.dealerId } });
};
