'use strict';

/** Dealer Office profit rate: INR per rounded kW. */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE subvendors
        ADD COLUMN IF NOT EXISTS profit_per_kw NUMERIC(14, 2) NOT NULL DEFAULT 0;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE subvendors
        DROP COLUMN IF EXISTS profit_per_kw;
    `);
  }
};
