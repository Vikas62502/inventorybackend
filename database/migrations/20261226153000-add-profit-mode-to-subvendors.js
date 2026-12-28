'use strict';

/** Dealer Office profit method: kw or percent. Only one is active. */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM information_schema.columns
          WHERE table_name = 'subvendors' AND column_name = 'profit_mode'
        ) THEN
          ALTER TABLE subvendors
            ADD COLUMN profit_mode VARCHAR(16) NOT NULL DEFAULT 'kw';
          UPDATE subvendors
            SET profit_mode = 'percent'
            WHERE COALESCE(profit_per_kw, 0) = 0
              AND COALESCE(profit_ratio, 0) > 0;
        END IF;
      END $$;
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`
      ALTER TABLE subvendors
        DROP COLUMN IF EXISTS profit_mode;
    `);
  }
};
