'use strict';

/**
 * Durable Meta Lead Ads webhook inbox.
 * Dedupes repeated leadgen notifications by leadgen_id; other events by payload_hash.
 */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS meta_webhook_events (
        id UUID PRIMARY KEY,
        page_id VARCHAR(128) NULL,
        field VARCHAR(64) NOT NULL,
        leadgen_id VARCHAR(128) NULL,
        form_id VARCHAR(128) NULL,
        ad_id VARCHAR(128) NULL,
        payload JSONB NOT NULL,
        payload_hash VARCHAR(64) NOT NULL,
        processing_status VARCHAR(32) NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT NULL,
        received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        processed_at TIMESTAMPTZ NULL
      );
    `);
    await queryInterface.sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_meta_webhook_leadgen_id
        ON meta_webhook_events (leadgen_id)
        WHERE leadgen_id IS NOT NULL;
    `);
    await queryInterface.sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_meta_webhook_payload_hash
        ON meta_webhook_events (payload_hash);
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_meta_webhook_events_status
        ON meta_webhook_events (processing_status);
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_meta_webhook_events_received_at
        ON meta_webhook_events (received_at);
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_meta_webhook_events_page_id
        ON meta_webhook_events (page_id);
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      DROP TABLE IF EXISTS meta_webhook_events;
    `);
  }
};
