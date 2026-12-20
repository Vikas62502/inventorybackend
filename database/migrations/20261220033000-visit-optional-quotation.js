'use strict';

/** Dealer site visits can be scheduled without a quotation. */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE visits
        ALTER COLUMN "quotationId" DROP NOT NULL;
    `);
    await queryInterface.sequelize.query(`
      ALTER TABLE visits
        ADD COLUMN IF NOT EXISTS "customerName" VARCHAR(200) NULL;
    `);
    await queryInterface.sequelize.query(`
      ALTER TABLE visits
        ADD COLUMN IF NOT EXISTS "customerMobile" VARCHAR(20) NULL;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE visits DROP COLUMN IF EXISTS "customerMobile";
    `);
    await queryInterface.sequelize.query(`
      ALTER TABLE visits DROP COLUMN IF EXISTS "customerName";
    `);
  }
};
