'use strict';

/** §DE — visits.rowDiagramImage for Admin Completion details. */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE visits
        ADD COLUMN IF NOT EXISTS "rowDiagramImage" VARCHAR(1000) NULL;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE visits DROP COLUMN IF EXISTS "rowDiagramImage";
    `);
  }
};
