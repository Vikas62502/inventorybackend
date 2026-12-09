'use strict';

/** §CZ — Vendor leaser Debit / Credit (entry_type). */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE subvendor_leaser_payments
        ADD COLUMN IF NOT EXISTS entry_type VARCHAR(16) NOT NULL DEFAULT 'Debit';
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE subvendor_leaser_payments
        DROP COLUMN IF EXISTS entry_type;
    `);
  }
};
