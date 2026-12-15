'use strict';

/** Deepcall Push Report Webhook inbox (Sarv / Deepcall GODBLESSYOU handshake). */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS deepcall_call_reports (
        id UUID PRIMARY KEY,
        call_id VARCHAR(128) NOT NULL,
        call_status INTEGER NULL,
        c_type VARCHAR(16) NULL,
        did VARCHAR(64) NULL,
        camp_id INTEGER NULL,
        user_id VARCHAR(64) NULL,
        c_number VARCHAR(32) NULL,
        master_agent INTEGER NULL,
        first_attended VARCHAR(32) NULL,
        talk_duration INTEGER NULL,
        last_first_duration INTEGER NULL,
        ivr_s_time VARCHAR(32) NULL,
        ivr_e_time VARCHAR(32) NULL,
        exit_code INTEGER NULL,
        payload JSONB NOT NULL,
        received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryInterface.sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_deepcall_call_reports_call_id
        ON deepcall_call_reports (call_id);
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_call_reports_c_number
        ON deepcall_call_reports (c_number);
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_call_reports_received_at
        ON deepcall_call_reports (received_at);
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_call_reports_c_type
        ON deepcall_call_reports (c_type);
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`DROP TABLE IF EXISTS deepcall_call_reports;`);
  }
};
