'use strict';

/** §DA — Office Outside Quotation ID: UUID PK → VARCHAR OO-XXXXXXXX. */

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      DO $$
      DECLARE
        fk_name text;
      BEGIN
        SELECT conname INTO fk_name
          FROM pg_constraint
         WHERE confrelid = 'office_outside_records'::regclass
           AND contype = 'f'
           AND conrelid = 'office_outside_ledger'::regclass
         LIMIT 1;
        IF fk_name IS NOT NULL THEN
          EXECUTE format('ALTER TABLE office_outside_ledger DROP CONSTRAINT %I', fk_name);
        END IF;

        ALTER TABLE office_outside_records ALTER COLUMN id TYPE VARCHAR(64) USING id::text;
        BEGIN
          ALTER TABLE office_outside_records ALTER COLUMN id DROP DEFAULT;
        EXCEPTION WHEN others THEN NULL;
        END;
        ALTER TABLE office_outside_ledger ALTER COLUMN record_id TYPE VARCHAR(64) USING record_id::text;

        WITH map AS (
          SELECT id AS old_id,
                 'OO-' || UPPER(LEFT(REPLACE(id, '-', ''), 8)) AS short_id,
                 'OO-' || UPPER(LEFT(REPLACE(id, '-', ''), 12)) AS long_id
            FROM office_outside_records
           WHERE id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-'
        ),
        picked AS (
          SELECT old_id,
                 CASE
                   WHEN COUNT(*) OVER (PARTITION BY short_id) > 1 THEN long_id
                   ELSE short_id
                 END AS new_id
            FROM map
        )
        UPDATE office_outside_ledger l
           SET record_id = p.new_id
          FROM picked p
         WHERE l.record_id = p.old_id;

        WITH map AS (
          SELECT id AS old_id,
                 'OO-' || UPPER(LEFT(REPLACE(id, '-', ''), 8)) AS short_id,
                 'OO-' || UPPER(LEFT(REPLACE(id, '-', ''), 12)) AS long_id
            FROM office_outside_records
           WHERE id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-'
        ),
        picked AS (
          SELECT old_id,
                 CASE
                   WHEN COUNT(*) OVER (PARTITION BY short_id) > 1 THEN long_id
                   ELSE short_id
                 END AS new_id
            FROM map
        )
        UPDATE office_outside_records r
           SET id = p.new_id
          FROM picked p
         WHERE r.id = p.old_id;

        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'office_outside_ledger_record_id_fkey'
        ) THEN
          ALTER TABLE office_outside_ledger
            ADD CONSTRAINT office_outside_ledger_record_id_fkey
            FOREIGN KEY (record_id) REFERENCES office_outside_records(id) ON DELETE CASCADE;
        END IF;
      END $$;
    `);
  },

  async down() {
    // Irreversible: OO-* ids are not UUIDs.
  }
};
