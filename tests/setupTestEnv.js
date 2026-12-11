/**
 * Preloaded (node -r) by every test run before any application module.
 * Tests must never see .env: it holds shared/production credentials. Only .env.test
 * (or variables exported by CI) are used, and config/database.ts refuses non-test databases.
 */
const path = require('path');
const dotenv = require('dotenv');

process.env.NODE_ENV = 'test';
dotenv.config({ path: path.resolve(__dirname, '..', '.env.test'), override: true });
process.env.NODE_ENV = 'test';
process.env.META_LEAD_WEBHOOK_WORKER = 'false';
