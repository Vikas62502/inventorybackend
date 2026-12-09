'use strict';

/** §DB — Accounts PI uploads on Office Outside quotation id. */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE office_outside_records
        ADD COLUMN IF NOT EXISTS pi_upload_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS pi_upload_url TEXT;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE office_outside_records
        DROP COLUMN IF EXISTS pi_upload_url,
        DROP COLUMN IF EXISTS pi_upload_urls;
    `);
  }
};
