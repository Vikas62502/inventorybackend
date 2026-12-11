'use strict';

/**
 * Requeue audit columns for meta_webhook_events (additive only).
 * Records who last requeued an event, when, and how many times.
 */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE meta_webhook_events
        ADD COLUMN IF NOT EXISTS requeue_count INTEGER NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS last_requeued_at TIMESTAMPTZ NULL,
        ADD COLUMN IF NOT EXISTS last_requeued_by VARCHAR(128) NULL;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE meta_webhook_events
        DROP COLUMN IF EXISTS requeue_count,
        DROP COLUMN IF EXISTS last_requeued_at,
        DROP COLUMN IF EXISTS last_requeued_by;
    `);
  }
};
