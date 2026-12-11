'use strict';

/**
 * Processing lifecycle columns for meta_webhook_events (additive only).
 * next_attempt_at: retry backoff; processing_started_at: claim lease for stale recovery.
 */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE meta_webhook_events
        ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NULL,
        ADD COLUMN IF NOT EXISTS processing_started_at TIMESTAMPTZ NULL,
        ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_meta_webhook_events_leadgen_queue
        ON meta_webhook_events (processing_status, next_attempt_at, received_at)
        WHERE field = 'leadgen';
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      DROP INDEX IF EXISTS idx_meta_webhook_events_leadgen_queue;
    `);
    await queryInterface.sequelize.query(`
      ALTER TABLE meta_webhook_events
        DROP COLUMN IF EXISTS next_attempt_at,
        DROP COLUMN IF EXISTS processing_started_at,
        DROP COLUMN IF EXISTS updated_at;
    `);
  }
};
