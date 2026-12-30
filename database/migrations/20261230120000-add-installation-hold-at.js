'use strict';

/** Retrieve from Installation keeps progress for one day. */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "installationHoldAt" TIMESTAMPTZ NULL;'
    );
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query('ALTER TABLE quotations DROP COLUMN IF EXISTS "installationHoldAt";');
  }
};
