'use strict';

/** Deepcall V2.0 store: synced employees/groups/roles/call logs, sync runs, API audit log. */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS deepcall_employees (
        unique_id INTEGER PRIMARY KEY,
        name VARCHAR(255) NULL,
        email VARCHAR(255) NULL,
        phone VARCHAR(64) NULL,
        role_name VARCHAR(128) NULL,
        parent_name VARCHAR(255) NULL,
        type VARCHAR(64) NULL,
        status INTEGER NULL,
        is_deleted INTEGER NOT NULL DEFAULT 0,
        group_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        payload JSONB NOT NULL,
        synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_employees_name ON deepcall_employees (name);
    `);
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS deepcall_groups (
        unique_id INTEGER PRIMARY KEY,
        name VARCHAR(255) NULL,
        status INTEGER NULL,
        agents JSONB NOT NULL DEFAULT '[]'::jsonb,
        payload JSONB NOT NULL,
        synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS deepcall_roles (
        unique_id INTEGER PRIMARY KEY,
        name VARCHAR(255) NULL,
        status INTEGER NULL,
        agent_count INTEGER NULL,
        payload JSONB NOT NULL,
        synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS deepcall_call_logs (
        call_id VARCHAR(128) PRIMARY KEY,
        call_time TIMESTAMPTZ NULL,
        customer_number VARCHAR(64) NULL,
        call_status VARCHAR(64) NULL,
        agent_name VARCHAR(255) NULL,
        payload JSONB NOT NULL,
        first_synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_call_logs_call_time ON deepcall_call_logs (call_time);
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_call_logs_customer ON deepcall_call_logs (customer_number);
    `);
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS deepcall_sync_runs (
        id UUID PRIMARY KEY,
        resource VARCHAR(32) NOT NULL,
        status VARCHAR(16) NOT NULL,
        fetched INTEGER NOT NULL DEFAULT 0,
        upserted INTEGER NOT NULL DEFAULT 0,
        params JSONB NULL,
        error TEXT NULL,
        triggered_by VARCHAR(64) NULL,
        started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        finished_at TIMESTAMPTZ NULL
      );
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_sync_runs_started ON deepcall_sync_runs (started_at DESC);
    `);
    await queryInterface.sequelize.query(`
      CREATE TABLE IF NOT EXISTS deepcall_api_logs (
        id UUID PRIMARY KEY,
        slug VARCHAR(96) NOT NULL,
        actor_id VARCHAR(64) NULL,
        actor_role VARCHAR(64) NULL,
        success BOOLEAN NOT NULL,
        http_status INTEGER NULL,
        deepcall_code INTEGER NULL,
        duration_ms INTEGER NULL,
        call_id VARCHAR(128) NULL,
        request JSONB NULL,
        response JSONB NULL,
        error TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_api_logs_created ON deepcall_api_logs (created_at DESC);
    `);
    await queryInterface.sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_api_logs_slug ON deepcall_api_logs (slug);
    `);
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`DROP TABLE IF EXISTS deepcall_api_logs;`);
    await queryInterface.sequelize.query(`DROP TABLE IF EXISTS deepcall_sync_runs;`);
    await queryInterface.sequelize.query(`DROP TABLE IF EXISTS deepcall_call_logs;`);
    await queryInterface.sequelize.query(`DROP TABLE IF EXISTS deepcall_roles;`);
    await queryInterface.sequelize.query(`DROP TABLE IF EXISTS deepcall_groups;`);
    await queryInterface.sequelize.query(`DROP TABLE IF EXISTS deepcall_employees;`);
  }
};
