'use strict';

/** Logged-in user GPS points (web + APK) for the admin day road map. */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS user_location_points (
        id           BIGSERIAL PRIMARY KEY,
        user_id      VARCHAR(64) NOT NULL,
        user_role    VARCHAR(40) NULL,
        user_name    VARCHAR(255) NULL,
        latitude     DOUBLE PRECISION NOT NULL,
        longitude    DOUBLE PRECISION NOT NULL,
        accuracy     REAL NULL,
        source       VARCHAR(16) NULL,
        recorded_at  TIMESTAMPTZ NOT NULL,
        day_ist      DATE NOT NULL,
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS ulp_day_user_time_idx
        ON user_location_points (day_ist, user_id, recorded_at);
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`DROP TABLE IF EXISTS user_location_points;`);
  }
};
