'use strict';

/**
 * Graph API Lead Ads snapshot table.
 * Unique meta_lead_id prevents duplicate Meta leads.
 */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS meta_lead_ads (
        id UUID PRIMARY KEY,
        meta_lead_id VARCHAR(128) NOT NULL,
        page_id VARCHAR(128) NULL,
        form_id VARCHAR(128) NULL,
        form_name VARCHAR(255) NULL,
        full_name VARCHAR(255) NULL,
        phone_number VARCHAR(64) NULL,
        email VARCHAR(255) NULL,
        field_data JSONB NULL,
        created_time TIMESTAMPTZ NULL,
        ad_id VARCHAR(128) NULL,
        ad_name VARCHAR(255) NULL,
        campaign_id VARCHAR(128) NULL,
        campaign_name VARCHAR(255) NULL,
        adset_id VARCHAR(128) NULL,
        raw_response JSONB NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryInterface.sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_meta_lead_ads_meta_lead_id
        ON meta_lead_ads (meta_lead_id);
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_meta_lead_ads_form_id
        ON meta_lead_ads (form_id);
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_meta_lead_ads_page_id
        ON meta_lead_ads (page_id);
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      DROP TABLE IF EXISTS meta_lead_ads;
    `);
  }
};
