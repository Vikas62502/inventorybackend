import sequelize from './database';
import logger from './logger';

/** Skip ALTER when the column already exists — IF NOT EXISTS still takes an exclusive lock. */
const tableColumnMeta = async (
  table: string,
  column: string
): Promise<{ character_maximum_length: number | null } | null> => {
  const [rows] = await sequelize.query(
    `SELECT character_maximum_length
     FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = :table AND column_name = :column
     LIMIT 1`,
    { replacements: { table, column } }
  );
  return Array.isArray(rows) && rows[0] ? (rows[0] as { character_maximum_length: number | null }) : null;
};

const addColumnIfMissing = async (table: string, column: string, ddl: string): Promise<void> => {
  if (await tableColumnMeta(table, column)) return;
  await sequelize.query(ddl);
};

const quotationColumnMeta = (column: string) => tableColumnMeta('quotations', column);

const addQuotationColumnIfMissing = async (column: string, ddl: string): Promise<void> => {
  await addColumnIfMissing('quotations', column, ddl);
};

/** Accounts Proposal on admin approve. */
const ensureQuotationProposalColumn = async (): Promise<void> => {
  try {
    await addQuotationColumnIfMissing(
      'proposal',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS proposal NUMERIC(14,2);'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure quotations.proposal column', { message });
  }
};

/** Bank fees on loan / cash+loan. Cash stores 0. */
const ensureBankFeesColumns = async (): Promise<void> => {
  try {
    await addQuotationColumnIfMissing(
      'bank_fees',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS bank_fees NUMERIC(14,2) DEFAULT 0;'
    );
    await addColumnIfMissing(
      'office_outside_records',
      'bank_fees',
      'ALTER TABLE office_outside_records ADD COLUMN IF NOT EXISTS bank_fees NUMERIC(14,2) NOT NULL DEFAULT 0;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure bank_fees columns', { message });
  }
};

/** §DO — PI Upload “Send to uploaded” without a file (QT + OO). */
const ensurePiMarkedUploadedColumns = async (): Promise<void> => {
  try {
    await addQuotationColumnIfMissing(
      'pi_marked_uploaded',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS pi_marked_uploaded BOOLEAN NOT NULL DEFAULT false;'
    );
    await addColumnIfMissing(
      'office_outside_records',
      'pi_marked_uploaded',
      'ALTER TABLE office_outside_records ADD COLUMN IF NOT EXISTS pi_marked_uploaded BOOLEAN NOT NULL DEFAULT false;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure pi_marked_uploaded columns', { message });
  }
};

/** §DP — IFSC as typed (loan/mix approve + file login); widen past VARCHAR(11). */
const ensureIfscColumnsWide = async (): Promise<void> => {
  const alterOne = async (col: string): Promise<void> => {
    try {
      const meta = await quotationColumnMeta(col);
      if (!meta || (meta.character_maximum_length != null && meta.character_maximum_length >= 32)) return;
      await sequelize.query(`ALTER TABLE quotations ALTER COLUMN "${col}" TYPE VARCHAR(32);`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn(`Could not widen quotations.${col}`, { message });
    }
  };
  await alterOne('bankIfsc');
  await alterOne('fileBankIfsc');
  await alterOne('bank_ifsc');
  await alterOne('file_bank_ifsc');
};

/** Idempotent: Payment Management → Admin Installation release flags. */
const ensureInstallationReleaseColumns = async (): Promise<void> => {
  try {
    await addQuotationColumnIfMissing(
      'installationReadyForInstaller',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "installationReadyForInstaller" BOOLEAN NOT NULL DEFAULT false;'
    );
    await addQuotationColumnIfMissing(
      'installationReleasedAt',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "installationReleasedAt" TIMESTAMPTZ NULL;'
    );
    await addQuotationColumnIfMissing(
      'installationHoldAt',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "installationHoldAt" TIMESTAMPTZ NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure quotations installation release columns', { message });
  }
};

/** Idempotent: keeps Sequelize model and DB in sync (avoids 500 on GET /api/quotations). */
const ensureInstallationScheduledAtColumn = async (): Promise<void> => {
  try {
    await addQuotationColumnIfMissing(
      'installationScheduledAt',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "installationScheduledAt" DATE NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure quotations.installationScheduledAt column', { message });
  }
};

const ensureSystemKwColumn = async (): Promise<void> => {
  try {
    await addQuotationColumnIfMissing(
      'system_kw',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS system_kw NUMERIC(10, 2) NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure quotations.system_kw column', { message });
  }
};

/** §BG — backfill only when the column is first added, so later unticks are not re-set on restart. */
const ensureIncludeLithiumBatteryColumn = async (): Promise<void> => {
  try {
    if (await tableColumnMeta('quotation_products', 'includeLithiumBattery')) return;
    await addColumnIfMissing(
      'quotation_products',
      'includeLithiumBattery',
      'ALTER TABLE quotation_products ADD COLUMN IF NOT EXISTS "includeLithiumBattery" BOOLEAN NOT NULL DEFAULT FALSE;'
    );
    await sequelize.query(
      `UPDATE quotation_products SET "includeLithiumBattery" = TRUE
       WHERE COALESCE(TRIM("batteryCapacity"), '') <> '' OR COALESCE("batteryPrice", 0) > 0;`
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure quotation_products.includeLithiumBattery column', { message });
  }
};

const ensurePaymentPhaseCollectDestinationColumn = async (): Promise<void> => {
  try {
    await sequelize.query(`
      ALTER TABLE quotation_payment_phases
        ADD COLUMN IF NOT EXISTS "collectDestination" VARCHAR(16) NULL,
        ADD COLUMN IF NOT EXISTS "collectVendorId" VARCHAR(64) NULL,
        ADD COLUMN IF NOT EXISTS "collectKind" VARCHAR(16) NULL,
        ADD COLUMN IF NOT EXISTS "collectSelfAmount" NUMERIC(14,2) NULL,
        ADD COLUMN IF NOT EXISTS "collectChairbordAmount" NUMERIC(14,2) NULL;
    `);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure quotation_payment_phases collect columns', { message });
  }
};

/** Deepcall Push Report Webhook inbox (Sarv GODBLESSYOU handshake). */
const ensureDeepcallCallReportsTable = async (): Promise<void> => {
  try {
    await sequelize.query(`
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
    await sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_deepcall_call_reports_call_id
        ON deepcall_call_reports (call_id);
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_call_reports_c_number
        ON deepcall_call_reports (c_number);
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_call_reports_c_number_last10
        ON deepcall_call_reports ((right(regexp_replace(COALESCE(c_number, ''), '[^0-9]', '', 'g'), 10)));
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_call_reports_received_at
        ON deepcall_call_reports (received_at);
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_call_reports_c_type
        ON deepcall_call_reports (c_type);
    `);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure deepcall_call_reports table', { message });
  }
};

/** Deepcall V2.0 store: synced employees/groups/roles/call logs, sync runs, API audit log. */
const ensureDeepcallV2StoreTables = async (): Promise<void> => {
  try {
    await sequelize.query(`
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
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_employees_name ON deepcall_employees (name);
    `);
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS deepcall_groups (
        unique_id INTEGER PRIMARY KEY,
        name VARCHAR(255) NULL,
        status INTEGER NULL,
        agents JSONB NOT NULL DEFAULT '[]'::jsonb,
        payload JSONB NOT NULL,
        synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS deepcall_roles (
        unique_id INTEGER PRIMARY KEY,
        name VARCHAR(255) NULL,
        status INTEGER NULL,
        agent_count INTEGER NULL,
        payload JSONB NOT NULL,
        synced_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(`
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
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_call_logs_call_time ON deepcall_call_logs (call_time);
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_call_logs_customer ON deepcall_call_logs (customer_number);
    `);
    await sequelize.query(`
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
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_sync_runs_started ON deepcall_sync_runs (started_at DESC);
    `);
    await sequelize.query(`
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
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_api_logs_created ON deepcall_api_logs (created_at DESC);
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_deepcall_api_logs_slug ON deepcall_api_logs (slug);
    `);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure Deepcall V2 store tables', { message });
  }
};

const ensureDeepcallAgentDealerTables = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS deepcall_agent_dealers (
        agent_id INTEGER PRIMARY KEY,
        dealer_id VARCHAR(50) NULL,
        assigned_by VARCHAR(16) NOT NULL DEFAULT 'auto',
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS deepcall_agent_call_stats (
        range_key VARCHAR(64) PRIMARY KEY,
        total_calls INTEGER NOT NULL DEFAULT 0,
        connected_calls INTEGER NOT NULL DEFAULT 0,
        by_agent JSONB NOT NULL DEFAULT '{}'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure Deepcall agent dealer tables', { message });
  }
};

/** Durable inbox for Meta Lead Ads webhook notifications. */
const ensureMetaWebhookEventsTable = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS meta_webhook_events (
        id UUID PRIMARY KEY,
        page_id VARCHAR(128) NULL,
        field VARCHAR(64) NOT NULL,
        leadgen_id VARCHAR(128) NULL,
        form_id VARCHAR(128) NULL,
        ad_id VARCHAR(128) NULL,
        payload JSONB NOT NULL,
        payload_hash VARCHAR(64) NOT NULL,
        processing_status VARCHAR(32) NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0,
        last_error TEXT NULL,
        received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        processed_at TIMESTAMPTZ NULL
      );
    `);
    await sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_meta_webhook_leadgen_id
        ON meta_webhook_events (leadgen_id)
        WHERE leadgen_id IS NOT NULL;
    `);
    await sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_meta_webhook_payload_hash
        ON meta_webhook_events (payload_hash);
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_meta_webhook_events_status
        ON meta_webhook_events (processing_status);
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_meta_webhook_events_received_at
        ON meta_webhook_events (received_at);
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_meta_webhook_events_page_id
        ON meta_webhook_events (page_id);
    `);
    await sequelize.query(`
      ALTER TABLE meta_webhook_events
        ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NULL,
        ADD COLUMN IF NOT EXISTS processing_started_at TIMESTAMPTZ NULL,
        ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        ADD COLUMN IF NOT EXISTS requeue_count INTEGER NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS last_requeued_at TIMESTAMPTZ NULL,
        ADD COLUMN IF NOT EXISTS last_requeued_by VARCHAR(128) NULL;
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_meta_webhook_events_leadgen_queue
        ON meta_webhook_events (processing_status, next_attempt_at, received_at)
        WHERE field = 'leadgen';
    `);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure meta_webhook_events table', { message });
  }
};

/** Graph API Lead Ads snapshot table, unique on Meta lead id. */
const ensureMetaLeadAdsTable = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS meta_lead_ads (
        id UUID PRIMARY KEY,
        meta_lead_id VARCHAR(128) NOT NULL,
        page_id VARCHAR(128) NULL,
        form_id VARCHAR(128) NULL,
        form_name VARCHAR(255) NULL,
        full_name VARCHAR(255) NULL,
        phone_number VARCHAR(64) NULL,
        email VARCHAR(255) NULL,
        field_data JSONB NULL,
        created_time TIMESTAMPTZ NULL,
        ad_id VARCHAR(128) NULL,
        ad_name VARCHAR(255) NULL,
        campaign_id VARCHAR(128) NULL,
        campaign_name VARCHAR(255) NULL,
        adset_id VARCHAR(128) NULL,
        raw_response JSONB NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_meta_lead_ads_meta_lead_id
        ON meta_lead_ads (meta_lead_id);
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_meta_lead_ads_form_id
        ON meta_lead_ads (form_id);
    `);
    await sequelize.query(`
      CREATE INDEX IF NOT EXISTS idx_meta_lead_ads_page_id
        ON meta_lead_ads (page_id);
    `);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure meta_lead_ads table', { message });
  }
};

/** Dealer pool per Meta lead form. Meta Lead Ads assignment replaces sheet pools. */
const ensureMetaLeadFormAssignmentsTable = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS meta_lead_form_assignments (
        form_id VARCHAR(128) PRIMARY KEY,
        form_name VARCHAR(255) NULL,
        enabled BOOLEAN NOT NULL DEFAULT FALSE,
        dealer_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
        active_limit_per_dealer INTEGER NOT NULL DEFAULT 1,
        batch_id VARCHAR(50) NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure meta_lead_form_assignments table', { message });
  }
};

/** Meta form email + Q&A on calling_leads (§BW). rawPayload already exists on most DBs. */
const ensureCallingLeadFormColumns = async (): Promise<void> => {
  try {
    await addColumnIfMissing(
      'calling_leads',
      'email',
      'ALTER TABLE calling_leads ADD COLUMN IF NOT EXISTS email VARCHAR(256) NULL;'
    );
    await addColumnIfMissing(
      'calling_leads',
      'formAnswers',
      'ALTER TABLE calling_leads ADD COLUMN IF NOT EXISTS "formAnswers" JSONB NULL;'
    );
    await addColumnIfMissing(
      'calling_leads',
      'rawPayload',
      'ALTER TABLE calling_leads ADD COLUMN IF NOT EXISTS "rawPayload" JSONB NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure calling_leads form columns', { message });
  }
};

/** Follow-up stage 1–7 on the dealer assignment. */
const ensureCallingFollowUpStageColumn = async (): Promise<void> => {
  try {
    await addColumnIfMissing(
      'dealer_lead_assignments',
      'follow_up_stage',
      'ALTER TABLE dealer_lead_assignments ADD COLUMN IF NOT EXISTS follow_up_stage INTEGER NULL;'
    );
    await sequelize.query(`
      UPDATE dealer_lead_assignments
         SET follow_up_stage = 1
       WHERE status = 'rescheduled'
         AND follow_up_stage IS NULL;
    `);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure dealer_lead_assignments.follow_up_stage column', { message });
  }
};

/** Custom calling lead dropdown (§DJ) — distinct from batch sourceType. */
const ensureCallingLeadSourceColumn = async (): Promise<void> => {
  try {
    await addColumnIfMissing(
      'calling_leads',
      'lead_source',
      'ALTER TABLE calling_leads ADD COLUMN IF NOT EXISTS lead_source VARCHAR(40) NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure calling_leads.lead_source column', { message });
  }
};

/** Social vs Calling source snapshot on each calling action; backfills rows saved before the columns existed. */
const ensureCallingActionSourceColumns = async (): Promise<void> => {
  try {
    await sequelize.query(`
      ALTER TABLE calling_action_history
        ADD COLUMN IF NOT EXISTS "sourceType" VARCHAR(32) NULL,
        ADD COLUMN IF NOT EXISTS "platform" VARCHAR(64) NULL,
        ADD COLUMN IF NOT EXISTS "campaignName" VARCHAR(256) NULL,
        ADD COLUMN IF NOT EXISTS "sheetSourceId" VARCHAR(50) NULL,
        ADD COLUMN IF NOT EXISTS "uploadFileName" VARCHAR(255) NULL,
        ADD COLUMN IF NOT EXISTS "externalId" VARCHAR(255) NULL;
    `);
    await sequelize.query(CALLING_ACTION_SOURCE_BACKFILL_SQL);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure calling_action_history source columns', { message });
  }
};

const CALLING_ACTION_SOURCE_BACKFILL_SQL = `
  UPDATE calling_action_history h
     SET "sourceType" = CASE
           WHEN l."sheetSourceId" IS NOT NULL THEN COALESCE(NULLIF(b."sourceType", 'csv'), 'google_sheet')
           ELSE COALESCE(NULLIF(b."sourceType", ''), 'csv')
         END,
         "platform" = l."platform",
         "campaignName" = l."campaignName",
         "sheetSourceId" = l."sheetSourceId",
         "uploadFileName" = b."fileName",
         "externalId" = l."externalId"
    FROM calling_leads l
    LEFT JOIN calling_lead_upload_batches b ON b.id = l."batchId"
   WHERE h."leadId" = l.id AND h."sourceType" IS NULL;
`;

const ensureProductUnitColumn = async (): Promise<void> => {
  try {
    await addColumnIfMissing(
      'products',
      'unit',
      'ALTER TABLE products ADD COLUMN IF NOT EXISTS unit VARCHAR(50) NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure products.unit column', { message });
  }
};

const ensureInstallationTeamsSchema = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS "installation_teams" (
        "id" VARCHAR(50) PRIMARY KEY,
        "name" VARCHAR(255) NOT NULL,
        "username" VARCHAR(50) NOT NULL UNIQUE,
        "password" VARCHAR(255) NOT NULL,
        "isActive" BOOLEAN NOT NULL DEFAULT true,
        "createdBy" VARCHAR(50) NULL,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await addQuotationColumnIfMissing(
      'installationTeamId',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "installationTeamId" VARCHAR(50) NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure installation_teams / quotations.installationTeamId', { message });
  }
};

/** Idempotent: Admin Users tab dashboard access JSONB. */
const ensureDealerRepresentativeColumns = async (): Promise<void> => {
  try {
    await addColumnIfMissing(
      'dealers',
      'representativeIds',
      'ALTER TABLE dealers ADD COLUMN IF NOT EXISTS "representativeIds" JSONB NOT NULL DEFAULT \'[]\'::jsonb;'
    );
    await addColumnIfMissing(
      'dealers',
      'seniorRepresentativeId',
      'ALTER TABLE dealers ADD COLUMN IF NOT EXISTS "seniorRepresentativeId" VARCHAR(50) NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure dealer representative columns', { message });
  }
};

const ensureUserAccessColumns = async (): Promise<void> => {
  try {
    await addColumnIfMissing(
      'dealers',
      'access',
      "ALTER TABLE dealers ADD COLUMN IF NOT EXISTS access JSONB NOT NULL DEFAULT '[]'::jsonb;"
    );
    await addColumnIfMissing(
      'account_managers',
      'access',
      "ALTER TABLE account_managers ADD COLUMN IF NOT EXISTS access JSONB NOT NULL DEFAULT '[]'::jsonb;"
    );
    await addColumnIfMissing(
      'visitors',
      'access',
      "ALTER TABLE visitors ADD COLUMN IF NOT EXISTS access JSONB NOT NULL DEFAULT '[]'::jsonb;"
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure user access columns', { message });
  }
};

const PROFILE_COLUMNS_SQL: Array<[string, string]> = [
  ['gender', 'VARCHAR(20)'],
  ['dateOfBirth', 'DATE'],
  ['fatherName', 'VARCHAR(100)'],
  ['fatherContact', 'VARCHAR(15)'],
  ['governmentIdType', 'VARCHAR(50)'],
  ['governmentIdNumber', 'VARCHAR(50)'],
  ['employeeId', 'VARCHAR(50)'],
  ['addressStreet', 'TEXT'],
  ['addressCity', 'VARCHAR(100)'],
  ['addressState', 'VARCHAR(100)'],
  ['addressPincode', 'VARCHAR(6)']
];

/** Idempotent: unified Users create/edit profile fields on ops + visitors. */
const ensureUnifiedUserProfileColumns = async (): Promise<void> => {
  try {
    for (const [name, type] of PROFILE_COLUMNS_SQL) {
      await addColumnIfMissing(
        'account_managers',
        name,
        `ALTER TABLE account_managers ADD COLUMN IF NOT EXISTS "${name}" ${type};`
      );
      if (name !== 'employeeId') {
        await addColumnIfMissing(
          'visitors',
          name,
          `ALTER TABLE visitors ADD COLUMN IF NOT EXISTS "${name}" ${type};`
        );
      }
    }
    await addColumnIfMissing(
      'visitors',
      'emailVerified',
      'ALTER TABLE visitors ADD COLUMN IF NOT EXISTS "emailVerified" BOOLEAN NOT NULL DEFAULT false;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure unified user profile columns', { message });
  }
};

/** Idempotent: §BD Subvendors + ledger (mirrors 20260928120000-create-subvendors-and-ledger.js). */
const SUBVENDOR_LEASER_PAYMENTS_SQL = `
  CREATE TABLE IF NOT EXISTS subvendor_leaser_payments (
    id            TEXT PRIMARY KEY,
    vendor_id     UUID NOT NULL REFERENCES subvendors(id) ON DELETE CASCADE,
    date          DATE NULL,
    amount        NUMERIC(14, 2) NOT NULL DEFAULT 0,
    type          VARCHAR(64) NOT NULL DEFAULT '',
    remark        TEXT NOT NULL DEFAULT '',
    customer_ids  JSONB NOT NULL DEFAULT '[]'::jsonb,
    sort_order    INTEGER NOT NULL DEFAULT 0,
    updated_by    VARCHAR(50) NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
  );
`;

const ensureSubvendorTables = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS subvendors (
        id            UUID PRIMARY KEY,
        kind          VARCHAR(32) NOT NULL CHECK (kind IN ('office_inside', 'office_outside')),
        dealer_id     VARCHAR(50) NULL REFERENCES dealers(id) ON DELETE SET NULL,
        name          VARCHAR(255) NOT NULL,
        contact_name  VARCHAR(255) NOT NULL DEFAULT '',
        mobile        VARCHAR(32)  NOT NULL DEFAULT '',
        email         VARCHAR(255) NOT NULL DEFAULT '',
        city          VARCHAR(128) NOT NULL DEFAULT '',
        category      VARCHAR(64)  NOT NULL DEFAULT 'Other',
        notes         TEXT         NOT NULL DEFAULT '',
        created_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
        updated_at    TIMESTAMPTZ  NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS subvendors_office_inside_dealer_uidx
        ON subvendors (dealer_id)
        WHERE kind = 'office_inside' AND dealer_id IS NOT NULL;
    `);
    await sequelize.query('CREATE INDEX IF NOT EXISTS subvendors_kind_idx ON subvendors (kind);');
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS subvendor_ledger (
        id               UUID PRIMARY KEY,
        quotation_id     VARCHAR(50) NOT NULL UNIQUE REFERENCES quotations(id) ON DELETE CASCADE,
        vendor_id        UUID NULL REFERENCES subvendors(id) ON DELETE SET NULL,
        loan_amount      NUMERIC(14, 2) NOT NULL DEFAULT 0,
        received_amount  NUMERIC(14, 2) NOT NULL DEFAULT 0,
        remaining        NUMERIC(14, 2) NOT NULL DEFAULT 0,
        proposal         NUMERIC(14, 2) NOT NULL DEFAULT 0,
        cost_of_site     NUMERIC(14, 2) NOT NULL DEFAULT 0,
        file_charges     NUMERIC(14, 2) NOT NULL DEFAULT 0,
        pi               NUMERIC(14, 2) NOT NULL DEFAULT 0,
        gst_charges      NUMERIC(14, 2) NOT NULL DEFAULT 0,
        others           NUMERIC(14, 2) NOT NULL DEFAULT 0,
        account_expenses NUMERIC(14, 2) NOT NULL DEFAULT 0,
        updated_by       VARCHAR(50) NULL,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS subvendor_ledger_vendor_idx ON subvendor_ledger (vendor_id);'
    );
    // §DM — Manage Others (accountExpenses); distinct from others (Vendor expense).
    await sequelize.query(`
      ALTER TABLE subvendor_ledger
        ADD COLUMN IF NOT EXISTS account_expenses NUMERIC(14, 2) NOT NULL DEFAULT 0;
    `);
    await sequelize.query(
      'ALTER TABLE subvendors ADD COLUMN IF NOT EXISTS profit_ratio NUMERIC(6, 2) NOT NULL DEFAULT 0;'
    );
    await sequelize.query(
      'ALTER TABLE subvendors ADD COLUMN IF NOT EXISTS profit_per_kw NUMERIC(14, 2) NOT NULL DEFAULT 0;'
    );
    // Add profit_mode once. Existing dealers with a saved ratio and no kW rate stay on percent.
    await sequelize.query(`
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
    await sequelize.query(`
      ALTER TABLE subvendors
        ADD COLUMN IF NOT EXISTS file_cost_per_kw NUMERIC(14, 2) NOT NULL DEFAULT 1000,
        ADD COLUMN IF NOT EXISTS leaser_paid NUMERIC(14, 2) NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS leaser_remaining NUMERIC(14, 2) NOT NULL DEFAULT 0;
    `);
    await sequelize.query(SUBVENDOR_LEASER_PAYMENTS_SQL);
    // §BM: client ids like `lp-self-{quotationId}-{phase}` are stored verbatim.
    await sequelize.query(`
      DO $$ BEGIN
        IF (SELECT data_type FROM information_schema.columns
            WHERE table_name = 'subvendor_leaser_payments' AND column_name = 'id') = 'uuid' THEN
          ALTER TABLE subvendor_leaser_payments ALTER COLUMN id TYPE TEXT USING id::text;
        END IF;
      END $$;
    `);
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS subvendor_leaser_payments_vendor_idx ON subvendor_leaser_payments (vendor_id, sort_order);'
    );
    // §CZ — Vendor leaser Debit / Credit (missing → Debit; legacy rows count as Debit).
    await sequelize.query(`
      ALTER TABLE subvendor_leaser_payments
        ADD COLUMN IF NOT EXISTS entry_type VARCHAR(16) NOT NULL DEFAULT 'Debit';
    `);
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS subvendor_bills (
        id              TEXT PRIMARY KEY,
        vendor_id       UUID NOT NULL REFERENCES subvendors(id) ON DELETE CASCADE,
        date            DATE NULL,
        basic_amount    NUMERIC(14, 2) NOT NULL DEFAULT 0,
        payment_mode    VARCHAR(64) NOT NULL DEFAULT '',
        remark          TEXT NOT NULL DEFAULT '',
        customer_ids    JSONB NOT NULL DEFAULT '[]'::jsonb,
        bill_file_name  VARCHAR(255) NOT NULL DEFAULT '',
        bill_file_data  TEXT NULL,
        bill_file_url   TEXT NULL,
        sort_order      INTEGER NOT NULL DEFAULT 0,
        updated_by      VARCHAR(50) NULL,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS subvendor_bills_vendor_idx ON subvendor_bills (vendor_id, sort_order);'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure subvendors / subvendor_ledger tables', { message });
  }
};

/** Office Outside records + ledger — separate from quotations (§BX). */
const ensureOfficeOutsideTables = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS office_outside_records (
        id                    VARCHAR(64) PRIMARY KEY,
        vendor_id             UUID NULL REFERENCES subvendors(id) ON DELETE SET NULL,
        customer_name         VARCHAR(255) NOT NULL DEFAULT '',
        customer_mobile       VARCHAR(32)  NOT NULL DEFAULT '',
        address               TEXT         NOT NULL DEFAULT '',
        city                  VARCHAR(128) NOT NULL DEFAULT '',
        system_kw             NUMERIC(10, 3) NOT NULL DEFAULT 0,
        subtotal              NUMERIC(14, 2) NOT NULL DEFAULT 0,
        file_type             VARCHAR(16)  NOT NULL DEFAULT 'cash',
        status                VARCHAR(32)  NOT NULL DEFAULT 'draft',
        sent_to_accounts_at   TIMESTAMPTZ  NULL,
        sent_to_accounts_by   VARCHAR(50)  NULL,
        slip_items            JSONB        NULL,
        slip_notes            TEXT         NOT NULL DEFAULT '',
        notes                 TEXT         NOT NULL DEFAULT '',
        created_by            VARCHAR(50)  NULL,
        updated_by            VARCHAR(50)  NULL,
        created_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
        updated_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS office_outside_records_vendor_idx ON office_outside_records (vendor_id);'
    );
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS office_outside_ledger (
        id               UUID PRIMARY KEY,
        record_id        VARCHAR(64) NOT NULL UNIQUE REFERENCES office_outside_records(id) ON DELETE CASCADE,
        vendor_id        UUID NULL REFERENCES subvendors(id) ON DELETE SET NULL,
        loan_amount      NUMERIC(14, 2) NOT NULL DEFAULT 0,
        received_amount  NUMERIC(14, 2) NOT NULL DEFAULT 0,
        remaining        NUMERIC(14, 2) NOT NULL DEFAULT 0,
        proposal         NUMERIC(14, 2) NOT NULL DEFAULT 0,
        cost_of_site     NUMERIC(14, 2) NOT NULL DEFAULT 0,
        file_charges     NUMERIC(14, 2) NOT NULL DEFAULT 0,
        pi               NUMERIC(14, 2) NOT NULL DEFAULT 0,
        gst_charges      NUMERIC(14, 2) NOT NULL DEFAULT 0,
        others           NUMERIC(14, 2) NOT NULL DEFAULT 0,
        account_expenses NUMERIC(14, 2) NOT NULL DEFAULT 0,
        updated_by       VARCHAR(50) NULL,
        created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS office_outside_ledger_vendor_idx ON office_outside_ledger (vendor_id);'
    );
    // §DM — Manage Others on OO ledger (same field family as subvendor_ledger).
    await sequelize.query(`
      ALTER TABLE office_outside_ledger
        ADD COLUMN IF NOT EXISTS account_expenses NUMERIC(14, 2) NOT NULL DEFAULT 0;
    `);
    await sequelize.query(`
      ALTER TABLE office_outside_records
        ADD COLUMN IF NOT EXISTS installments_json JSONB NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS payment_status VARCHAR(16) NOT NULL DEFAULT 'pending',
        ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(30) NULL;
    `);
    await sequelize.query(`
      ALTER TABLE office_outside_records
        ALTER COLUMN file_type DROP NOT NULL,
        ALTER COLUMN file_type DROP DEFAULT;
    `);
    await sequelize.query(`
      ALTER TABLE office_outside_ledger
        ADD COLUMN IF NOT EXISTS cash_amount NUMERIC(14, 2) NOT NULL DEFAULT 0;
    `);
    await sequelize.query(`
      ALTER TABLE office_outside_records
        ADD COLUMN IF NOT EXISTS loan_amount INTEGER NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS cash_amount INTEGER NOT NULL DEFAULT 0;
    `);
    await sequelize.query(`
      ALTER TABLE office_outside_records
        ADD COLUMN IF NOT EXISTS sent_to_outside_at TIMESTAMPTZ NULL;
    `);
    await sequelize.query(`
      ALTER TABLE office_outside_ledger
        ADD COLUMN IF NOT EXISTS loan_amount INTEGER NOT NULL DEFAULT 0,
        ADD COLUMN IF NOT EXISTS cash_amount INTEGER NOT NULL DEFAULT 0;
    `);
    await sequelize.query(`
      UPDATE office_outside_records r
      SET
        loan_amount = CASE
          WHEN COALESCE(r.loan_amount, 0) = 0 THEN ROUND(COALESCE(l.loan_amount, 0))::int
          ELSE r.loan_amount
        END,
        cash_amount = CASE
          WHEN COALESCE(r.cash_amount, 0) = 0 THEN ROUND(COALESCE(l.cash_amount, 0))::int
          ELSE r.cash_amount
        END
      FROM office_outside_ledger l
      WHERE l.record_id = r.id;
    `);
    await sequelize.query(`
      UPDATE office_outside_records
      SET loan_amount = ROUND(subtotal)::int
      WHERE COALESCE(loan_amount, 0) = 0
        AND LOWER(BTRIM(COALESCE(file_type, ''))) = 'loan'
        AND ROUND(subtotal) > 0;
    `);
    await sequelize.query(`
      UPDATE office_outside_ledger l
      SET
        loan_amount = r.loan_amount,
        cash_amount = CASE
          WHEN COALESCE(l.cash_amount, 0) = 0 THEN r.cash_amount
          ELSE l.cash_amount
        END
      FROM office_outside_records r
      WHERE l.record_id = r.id
        AND COALESCE(l.loan_amount, 0) = 0
        AND COALESCE(r.loan_amount, 0) > 0;
    `);
    await sequelize.query(`
      UPDATE office_outside_records
      SET customer_mobile = RIGHT(regexp_replace(COALESCE(customer_mobile, ''), '[^0-9]', '', 'g'), 10);
    `);
    await sequelize.query(`
      DELETE FROM office_outside_records
      WHERE id IN (
        SELECT id FROM (
          SELECT id,
            ROW_NUMBER() OVER (
              PARTITION BY customer_mobile
              ORDER BY updated_at DESC, created_at DESC, id DESC
            ) AS rn
          FROM office_outside_records
          WHERE length(customer_mobile) = 10
        ) ranked
        WHERE rn > 1
      );
    `);
    await sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS office_outside_mobile_unique
        ON office_outside_records (customer_mobile)
        WHERE length(customer_mobile) = 10;
    `);
    // §DB — Accounts PI uploads on OO quotation id.
    await sequelize.query(`
      ALTER TABLE office_outside_records
        ADD COLUMN IF NOT EXISTS pi_upload_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
        ADD COLUMN IF NOT EXISTS pi_upload_url TEXT;
    `);
    // §DA — Quotation ID is STRING OO-XXXXXXXX (not UUID). Alter PK + ledger FK, then
    // backfill legacy UUID rows to OO-{first 8 hex} so SPA never shows a bare UUID.
    await sequelize.query(`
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

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_name = 'office_outside_records' AND column_name = 'id'
             AND data_type = 'uuid'
        ) THEN
          ALTER TABLE office_outside_records ALTER COLUMN id TYPE VARCHAR(64) USING id::text;
        ELSIF EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_name = 'office_outside_records' AND column_name = 'id'
        ) THEN
          ALTER TABLE office_outside_records ALTER COLUMN id TYPE VARCHAR(64) USING id::text;
        END IF;

        BEGIN
          ALTER TABLE office_outside_records ALTER COLUMN id DROP DEFAULT;
        EXCEPTION WHEN others THEN NULL;
        END;

        IF EXISTS (
          SELECT 1 FROM information_schema.columns
           WHERE table_name = 'office_outside_ledger' AND column_name = 'record_id'
        ) THEN
          ALTER TABLE office_outside_ledger ALTER COLUMN record_id TYPE VARCHAR(64) USING record_id::text;
        END IF;

        -- Legacy UUID PKs → OO-XXXXXXXX (first 8 hex; collisions use 12 hex). One map keeps ledger in sync.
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

        -- Rewrite leaser / bill customer_ids that still hold the old UUID.
        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'subvendor_leaser_payments') THEN
          UPDATE subvendor_leaser_payments p
             SET customer_ids = (
               SELECT COALESCE(jsonb_agg(
                 CASE
                   WHEN jsonb_typeof(value) = 'string'
                        AND (value #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-'
                   THEN to_jsonb(('OO-' || UPPER(LEFT(REPLACE(value #>> '{}', '-', ''), 8)))::text)
                   ELSE value
                 END
               ), '[]'::jsonb)
               FROM jsonb_array_elements(COALESCE(p.customer_ids, '[]'::jsonb)) AS t(value)
             )
           WHERE p.customer_ids::text ~* '[0-9a-f]{8}-[0-9a-f]{4}-';
        END IF;

        IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'subvendor_bills') THEN
          UPDATE subvendor_bills p
             SET customer_ids = (
               SELECT COALESCE(jsonb_agg(
                 CASE
                   WHEN jsonb_typeof(value) = 'string'
                        AND (value #>> '{}') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-'
                   THEN to_jsonb(('OO-' || UPPER(LEFT(REPLACE(value #>> '{}', '-', ''), 8)))::text)
                   ELSE value
                 END
               ), '[]'::jsonb)
               FROM jsonb_array_elements(COALESCE(p.customer_ids, '[]'::jsonb)) AS t(value)
             )
           WHERE p.customer_ids::text ~* '[0-9a-f]{8}-[0-9a-f]{4}-';
        END IF;

        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'office_outside_ledger_record_id_fkey'
        ) THEN
          ALTER TABLE office_outside_ledger
            ADD CONSTRAINT office_outside_ledger_record_id_fkey
            FOREIGN KEY (record_id) REFERENCES office_outside_records(id) ON DELETE CASCADE;
        END IF;
      END $$;
    `);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure office_outside tables', { message });
  }
};

const JAIPUR_AJMER_SPREADSHEET_ID = '1XOBfLVkqJ6NHe8s1t-FAZXhwWUFwGfp3WwSYdHBriqk';

/** Oct 26 2026 — disable sources on the old Social Media spreadsheet. */
const ensureOldSheetSourcesDisabled = async (): Promise<void> => {
  try {
    await sequelize.query(
      `UPDATE calling_lead_sheet_sources
       SET enabled = false, "updatedAt" = NOW()
       WHERE "spreadsheetId" <> :spreadsheetId`,
      { replacements: { spreadsheetId: JAIPUR_AJMER_SPREADSHEET_ID } }
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not disable old Google Sheet sources', { message });
  }
};

/** One-shot: Meta CREATED must not live on dealer_lead_assignments.status. */
const ensureCreatedCallingAssignmentRemap = async (): Promise<void> => {
  try {
    await sequelize.query(`
      UPDATE "dealer_lead_assignments"
      SET
        "status" = (
          CASE
            WHEN "dealerId" IS NULL OR BTRIM("dealerId") = ''
              OR LOWER(BTRIM("dealerId")) IN ('unassigned', 'pool', 'open', 'null', 'none', '-', 'na', 'n/a')
            THEN 'queued'
            ELSE 'assigned'
          END
        )::"enum_dealer_lead_assignments_status",
        "assignedAt" = COALESCE("assignedAt", NOW()),
        "updatedAt" = NOW()
      WHERE LOWER(BTRIM(COALESCE("status"::text, ''))) IN ('created', 'open', 'pending');
    `);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not remap created calling assignment statuses', { message });
  }
};

/**
 * Admin approve + file-login unlock OTP (4-digit, 30 min TTL).
 * Unique (quotation_id, purpose) so approve | file_login_unlock can coexist.
 */
const ensureLoginOtpsTable = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS login_otps (
        id SERIAL PRIMARY KEY,
        account_type VARCHAR(40) NOT NULL,
        account_id VARCHAR(64) NOT NULL,
        otp_hash VARCHAR(128) NOT NULL,
        channel VARCHAR(16) NOT NULL,
        destination_masked VARCHAR(160) NOT NULL,
        attempts INTEGER NOT NULL DEFAULT 0,
        expires_at TIMESTAMPTZ NOT NULL,
        consumed_at TIMESTAMPTZ NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS login_otps_account_idx ON login_otps (account_type, account_id, created_at DESC);'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure login_otps table', { message });
  }
};

const ensureApprovalOtpsTable = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS approval_otps (
        id SERIAL PRIMARY KEY,
        quotation_id VARCHAR(50) NOT NULL,
        otp VARCHAR(4) NOT NULL,
        recipient_key VARCHAR(20) NOT NULL,
        mobile_number VARCHAR(15) NOT NULL,
        purpose VARCHAR(40) NOT NULL DEFAULT 'approve',
        expires_at TIMESTAMPTZ NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(
      `ALTER TABLE approval_otps
         ADD COLUMN IF NOT EXISTS purpose VARCHAR(40) NOT NULL DEFAULT 'approve';`
    );
    // §CU — who a metering_step OTP was sent to (audit / status timeline).
    await sequelize.query(
      'ALTER TABLE approval_otps ADD COLUMN IF NOT EXISTS recipient_user_id VARCHAR(64) NULL;'
    );
    // Legacy UNIQUE(quotation_id) → composite (quotation_id, purpose)
    await sequelize.query(
      'ALTER TABLE approval_otps DROP CONSTRAINT IF EXISTS approval_otps_quotation_id_key;'
    );
    await sequelize.query(
      'DROP INDEX IF EXISTS approval_otps_quotation_id_key;'
    );
    // §CX — step label of the pending OTP (copied into the verification history row on verify).
    await sequelize.query(
      'ALTER TABLE approval_otps ADD COLUMN IF NOT EXISTS step_label VARCHAR(160) NULL;'
    );
    // §93 / §CX — who verified the OTP at each step (customer timeline).
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS quotation_step_otp_verifications (
        id BIGSERIAL PRIMARY KEY,
        quotation_id VARCHAR(64) NOT NULL,
        purpose VARCHAR(40) NOT NULL,
        step_label VARCHAR(160) NOT NULL,
        visit_id VARCHAR(64) NULL,
        verified_by_user_id VARCHAR(64) NULL,
        verified_by_label VARCHAR(160) NOT NULL,
        verified_by_mobile VARCHAR(20) NULL,
        verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS qsov_quotation_idx ON quotation_step_otp_verifications (quotation_id, verified_at);'
    );
    // §CV — visit_action is keyed per visit: unique (quotation_id, purpose, COALESCE(visit_id,'')).
    await sequelize.query(
      'ALTER TABLE approval_otps ADD COLUMN IF NOT EXISTS visit_id VARCHAR(64) NULL;'
    );
    await sequelize.query('DROP INDEX IF EXISTS approval_otps_quotation_purpose_uidx;');
    await sequelize.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS approval_otps_quotation_purpose_visit_uidx
         ON approval_otps (quotation_id, purpose, COALESCE(visit_id, ''));`
    );
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS approval_otps_expires_at_idx ON approval_otps (expires_at);'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure approval_otps table', { message });
  }
};

/** §CC — stash OTP verifier on quotation between verify and approve (Status timeline). */
const ensureApprovalOtpVerifiedColumns = async (): Promise<void> => {
  try {
    await addQuotationColumnIfMissing(
      'approvalOtpVerifiedBy',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "approvalOtpVerifiedBy" VARCHAR(20) NULL;'
    );
    await addQuotationColumnIfMissing(
      'approvalOtpVerifiedAt',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "approvalOtpVerifiedAt" TIMESTAMPTZ NULL;'
    );
    // §CU — metering_step OTP audit (who verified the last forward metering step).
    await addQuotationColumnIfMissing(
      'meteringOtpVerifiedByUserId',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "meteringOtpVerifiedByUserId" VARCHAR(64) NULL;'
    );
    await addQuotationColumnIfMissing(
      'meteringOtpVerifiedAt',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "meteringOtpVerifiedAt" TIMESTAMPTZ NULL;'
    );
    // §CW — installation_submit OTP audit.
    await addQuotationColumnIfMissing(
      'installationOtpVerifiedByUserId',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "installationOtpVerifiedByUserId" VARCHAR(64) NULL;'
    );
    await addQuotationColumnIfMissing(
      'installationOtpVerifiedAt',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "installationOtpVerifiedAt" TIMESTAMPTZ NULL;'
    );
    // §CV — visit_action OTP audit.
    await addColumnIfMissing(
      'visits',
      'otpVerifiedBy',
      'ALTER TABLE visits ADD COLUMN IF NOT EXISTS "otpVerifiedBy" VARCHAR(64) NULL;'
    );
    await addColumnIfMissing(
      'visits',
      'otpVerifiedAt',
      'ALTER TABLE visits ADD COLUMN IF NOT EXISTS "otpVerifiedAt" TIMESTAMPTZ NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure approval OTP verified columns', { message });
  }
};

/**
 * §94 / §CY — Accounts → Expenses "Cost of site addition" (row per line, stage-level
 * verification columns repeated per row). Stages: dealer | visitor | installation |
 * metering | final_confirmation. Legacy quotations.extraExpensesJson is imported ONCE
 * as `pending` installation rows (Accounts re-verifies; nothing is auto-approved).
 */
const ensureSiteAdditionExpensesTable = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS quotation_site_addition_expenses (
        id VARCHAR(64) PRIMARY KEY,
        quotation_id VARCHAR(50) NOT NULL,
        stage TEXT NOT NULL,
        description TEXT NOT NULL,
        amount NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
        approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        source_status TEXT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(`
      ALTER TABLE quotation_site_addition_expenses
        ADD COLUMN IF NOT EXISTS proof_url TEXT NULL,
        ADD COLUMN IF NOT EXISTS proof_name TEXT NULL;
    `);
    await sequelize.query(`
      ALTER TABLE quotation_site_addition_expenses
        DROP CONSTRAINT IF EXISTS quotation_site_addition_expenses_stage_check,
        ADD CONSTRAINT quotation_site_addition_expenses_stage_check
          CHECK (stage IN ('dealer','visitor','installation','metering','final_confirmation')),
        ADD COLUMN IF NOT EXISTS verification TEXT NOT NULL DEFAULT 'pending',
        ADD COLUMN IF NOT EXISTS submitted_by_user_id TEXT NULL,
        ADD COLUMN IF NOT EXISTS submitted_by_label TEXT NULL,
        ADD COLUMN IF NOT EXISTS submitted_by_role TEXT NULL,
        ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ NULL,
        ADD COLUMN IF NOT EXISTS verified_by_user_id TEXT NULL,
        ADD COLUMN IF NOT EXISTS verified_by_label TEXT NULL,
        ADD COLUMN IF NOT EXISTS verify_remarks TEXT NULL;
    `);
    await sequelize.query(`
      DO $$ BEGIN
        IF NOT EXISTS (
          SELECT 1 FROM pg_constraint WHERE conname = 'quotation_site_addition_expenses_verification_check'
        ) THEN
          ALTER TABLE quotation_site_addition_expenses
            ADD CONSTRAINT quotation_site_addition_expenses_verification_check
            CHECK (verification IN ('pending','approved','rejected'));
        END IF;
      END $$;
    `);
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS qsae_quotation_stage_idx ON quotation_site_addition_expenses (quotation_id, stage);'
    );
    // One-off import of legacy installation expenses (idempotent: skips quotations that already have rows).
    await sequelize.query(`
      INSERT INTO quotation_site_addition_expenses
        (id, quotation_id, stage, description, amount, approved_at, source_status, created_at, verification, submitted_by_role)
      SELECT md5(random()::text || clock_timestamp()::text || q.id || e.ord::text),
             q.id,
             'installation',
             COALESCE(NULLIF(BTRIM(e.item->>'description'), ''), 'Expense'),
             GREATEST(COALESCE((e.item->>'amount')::numeric, 0), 0),
             COALESCE(q."installerActionAt", q."updatedAt", NOW()),
             'legacy_import',
             clock_timestamp(),
             'pending',
             'installer'
        FROM quotations q
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(q."extraExpensesJson"::jsonb) = 'array' THEN q."extraExpensesJson"::jsonb ELSE '[]'::jsonb END
        ) WITH ORDINALITY AS e(item, ord)
       WHERE COALESCE((e.item->>'amount')::numeric, 0) > 0
         AND NOT EXISTS (
           SELECT 1 FROM quotation_site_addition_expenses x
            WHERE x.quotation_id = q.id AND x.stage = 'installation'
         );
    `);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure quotation_site_addition_expenses table', { message });
  }
};

/** §84 — Quotation Ad Source (social | calling | custom | direct). */
const ensureQuotationLeadSourceColumn = async (): Promise<void> => {
  try {
    await addQuotationColumnIfMissing(
      'lead_source',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS lead_source VARCHAR(32) NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure quotations.lead_source column', { message });
  }
};

/** §CG — Admin Actions consent email Done state (proposal PDF). */
const ensureConsentEmailSentColumns = async (): Promise<void> => {
  try {
    await addQuotationColumnIfMissing(
      'consentEmailSentAt',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "consentEmailSentAt" TIMESTAMPTZ NULL;'
    );
    await addQuotationColumnIfMissing(
      'consentEmailSentTo',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "consentEmailSentTo" VARCHAR(255) NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure consent email sent columns', { message });
  }
};

/** Dealer edit unlock when File login is already_login / login_now. */
const ensureFileLoginDealerEditAccessColumn = async (): Promise<void> => {
  try {
    await addQuotationColumnIfMissing(
      'fileLoginDealerEditAccess',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "fileLoginDealerEditAccess" BOOLEAN NULL DEFAULT FALSE;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure fileLoginDealerEditAccess column', { message });
  }
};

/** Free-text loan / cash collection status (Meter Installation Pending Update). */
const ensureLoanCashStatusColumns = async (): Promise<void> => {
  try {
    await addQuotationColumnIfMissing(
      'loanStatus',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "loanStatus" TEXT NULL;'
    );
    await addQuotationColumnIfMissing(
      'cashStatus',
      'ALTER TABLE quotations ADD COLUMN IF NOT EXISTS "cashStatus" TEXT NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure loanStatus/cashStatus columns', { message });
  }
};

/** Visit Complete Visit media — meter + visitor geotag + row diagram (distinct from site images). */
const ensureVisitMeterGeotagColumns = async (): Promise<void> => {
  try {
    await addColumnIfMissing(
      'visits',
      'meterImage',
      'ALTER TABLE visits ADD COLUMN IF NOT EXISTS "meterImage" VARCHAR(1000) NULL;'
    );
    await addColumnIfMissing(
      'visits',
      'geotagImage',
      'ALTER TABLE visits ADD COLUMN IF NOT EXISTS "geotagImage" VARCHAR(1000) NULL;'
    );
    // §DE — Admin Completion details openability
    await addColumnIfMissing(
      'visits',
      'rowDiagramImage',
      'ALTER TABLE visits ADD COLUMN IF NOT EXISTS "rowDiagramImage" VARCHAR(1000) NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure visits meterImage/geotagImage/rowDiagramImage columns', { message });
  }
};

/** Dealer visits without a quotation store the customer on the visit row. */
const ensureVisitOptionalQuotationColumns = async (): Promise<void> => {
  try {
    await sequelize.query('ALTER TABLE visits ALTER COLUMN "quotationId" DROP NOT NULL;');
    await addColumnIfMissing(
      'visits',
      'customerName',
      'ALTER TABLE visits ADD COLUMN IF NOT EXISTS "customerName" VARCHAR(200) NULL;'
    );
    await addColumnIfMissing(
      'visits',
      'customerMobile',
      'ALTER TABLE visits ADD COLUMN IF NOT EXISTS "customerMobile" VARCHAR(20) NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure visits optional quotation columns', { message });
  }
};

/** Divisions such as Jaipur, Ajmer, and Chomu, plus per-user Accounts division access. */
const ensureDivisionsAndAccess = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS divisions (
        id VARCHAR(50) PRIMARY KEY,
        name VARCHAR(64) NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS divisions_name_lower_idx ON divisions (lower(name));
    `);
    for (const name of ['Jaipur', 'Ajmer', 'Chomu']) {
      await sequelize.query(
        `INSERT INTO divisions (id, name)
         SELECT :id, :name
         WHERE NOT EXISTS (SELECT 1 FROM divisions WHERE lower(name) = lower(:name))`,
        { replacements: { id: `division-${name.toLowerCase()}`, name } }
      );
    }

    const widenOffice = async (table: string) => {
      const camel = await tableColumnMeta(table, 'officeLocation');
      const snake = camel ? null : await tableColumnMeta(table, 'office_location');
      const column = camel ? 'officeLocation' : snake ? 'office_location' : null;
      const meta = camel || snake;
      if (!column || !meta) return;
      if (meta.character_maximum_length != null && meta.character_maximum_length < 64) {
        await sequelize.query(`ALTER TABLE ${table} ALTER COLUMN "${column}" TYPE VARCHAR(64)`);
      }
    };
    await widenOffice('quotations');
    await widenOffice('dealers');
    await widenOffice('visitors');
    await widenOffice('account_managers');

    for (const table of ['dealers', 'visitors', 'account_managers']) {
      await addColumnIfMissing(
        table,
        'divisionAccess',
        `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS "divisionAccess" VARCHAR(16) NOT NULL DEFAULT 'everyone'`
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure divisions and division access', { message });
  }
};

/** Daily dealer due statement: one locked link per dealer per date. */
const ensureDealerDueStatementsTable = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS dealer_due_statements (
        id VARCHAR(50) PRIMARY KEY,
        dealer_id VARCHAR(50) NOT NULL,
        statement_date DATE NOT NULL,
        token VARCHAR(80) NOT NULL UNIQUE,
        dealer_name VARCHAR(160) NOT NULL,
        dealer_mobile VARCHAR(20) NULL,
        snapshot JSONB NOT NULL,
        whatsapp_status VARCHAR(40) NULL,
        whatsapp_sent_at TIMESTAMPTZ NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (dealer_id, statement_date)
      );
    `);
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS dealer_due_statements_dealer_date_idx ON dealer_due_statements (dealer_id, statement_date);'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure dealer_due_statements table', { message });
  }
};

/** §120 — demapped calling leads keep a journey snapshot until CSV re-upload resumes them. */
const ensureCallingLeadDemapsTable = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS calling_lead_demaps (
        id VARCHAR(50) PRIMARY KEY,
        lead_id VARCHAR(50) NOT NULL,
        mobile_normalized VARCHAR(20) NOT NULL,
        journey_snapshot JSONB NOT NULL,
        demapped_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        demapped_by VARCHAR(50) NULL,
        resume_on_reupload BOOLEAN NOT NULL DEFAULT TRUE,
        resumed_at TIMESTAMPTZ NULL
      );
    `);
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS calling_lead_demaps_open_mobile_idx ON calling_lead_demaps (mobile_normalized) WHERE resumed_at IS NULL;'
    );
    await sequelize.query(
      'ALTER TABLE calling_lead_demaps ADD COLUMN IF NOT EXISTS batch_id VARCHAR(50) NULL;'
    );
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS calling_lead_demaps_batch_idx ON calling_lead_demaps (batch_id);'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure calling_lead_demaps table', { message });
  }
};

/** Date-range Demap list stays responsive when the selected range covers many calling leads. */
const ensureDemapListIndexes = async (): Promise<void> => {
  try {
    await sequelize.query('CREATE INDEX IF NOT EXISTS calling_leads_created_at_idx ON calling_leads ("createdAt");');
    await sequelize.query('CREATE INDEX IF NOT EXISTS calling_action_history_lead_action_idx ON calling_action_history ("leadId", "actionAt" DESC);');
    await sequelize.query('CREATE INDEX IF NOT EXISTS calling_action_history_action_at_idx ON calling_action_history ("actionAt");');
    await sequelize.query('CREATE INDEX IF NOT EXISTS quotations_calling_lead_id_idx ON quotations (calling_lead_id);');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure demap list indexes', { message });
  }
};

/** One row per Demap action, including CSV uploads reviewed in the Demap modal. */
const ensureCallingLeadDemapHistoryTable = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS calling_lead_demap_batches (
        id VARCHAR(50) PRIMARY KEY,
        source VARCHAR(20) NOT NULL DEFAULT 'list',
        file_name VARCHAR(255) NULL,
        from_date VARCHAR(10) NULL,
        to_date VARCHAR(10) NULL,
        requested_count INTEGER NOT NULL DEFAULT 0,
        demapped_count INTEGER NOT NULL DEFAULT 0,
        demapped_by VARCHAR(50) NULL,
        demapped_by_name VARCHAR(120) NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS calling_lead_demap_batches_created_idx ON calling_lead_demap_batches (created_at DESC);'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure calling_lead_demap_batches table', { message });
  }
};

/** Inbox rows so visit, lead, and follow-up alerts stay available as separate notifications. */
const ensureUserNotificationsTable = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS user_notifications (
        id VARCHAR(180) PRIMARY KEY,
        "userId" VARCHAR(64) NOT NULL,
        type VARCHAR(32) NOT NULL,
        title VARCHAR(240) NOT NULL,
        body TEXT NOT NULL,
        "visitId" VARCHAR(64) NULL,
        payload JSONB NULL,
        read BOOLEAN NOT NULL DEFAULT FALSE,
        "createdAt" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        "updatedAt" TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS user_notifications_user_created_idx ON user_notifications ("userId", "createdAt" DESC);'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure user_notifications table', { message });
  }
};

/** §DH — Earthing wire brand + size on quotation_products (VARCHAR(100), nullable). */
const ensureEarthingWireColumns = async (): Promise<void> => {
  try {
    await addColumnIfMissing(
      'quotation_products',
      'earthingWireSize',
      'ALTER TABLE quotation_products ADD COLUMN IF NOT EXISTS "earthingWireSize" VARCHAR(100) NULL;'
    );
    await addColumnIfMissing(
      'quotation_products',
      'earthingWireBrand',
      'ALTER TABLE quotation_products ADD COLUMN IF NOT EXISTS "earthingWireBrand" VARCHAR(100) NULL;'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure quotation_products earthingWireSize/earthingWireBrand columns', { message });
  }
};

/** Logged-in user GPS points (web + APK) for the admin day road map. */
const ensureUserLocationPointsTable = async (): Promise<void> => {
  try {
    await sequelize.query(`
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
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS ulp_day_user_time_idx ON user_location_points (day_ist, user_id, recorded_at);'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure user_location_points table', { message });
  }
};

/** §DG — Dealer Office (office_inside) Other expense per quotation. */
const ensureDealerOfficeOtherExpensesTable = async (): Promise<void> => {
  try {
    await sequelize.query(`
      CREATE TABLE IF NOT EXISTS quotation_dealer_office_other_expenses (
        quotation_id       VARCHAR(64) PRIMARY KEY,
        dealer_id          VARCHAR(64) NOT NULL,
        lines_json         JSONB NOT NULL DEFAULT '[]'::jsonb,
        total              INTEGER NOT NULL DEFAULT 0,
        proof_url          TEXT NULL,
        proof_name         TEXT NULL,
        verification       VARCHAR(16) NOT NULL DEFAULT 'pending',
        submitted_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        submitted_by_label TEXT NULL,
        verified_at        TIMESTAMPTZ NULL,
        verified_by_label  TEXT NULL,
        verify_remarks     TEXT NULL
      );
    `);
    await sequelize.query(`
      ALTER TABLE quotation_dealer_office_other_expenses
        ADD COLUMN IF NOT EXISTS proof_url TEXT NULL,
        ADD COLUMN IF NOT EXISTS proof_name TEXT NULL;
    `);
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS qdooe_verification_submitted_idx ON quotation_dealer_office_other_expenses (verification, submitted_at DESC);'
    );
    await sequelize.query(
      'CREATE INDEX IF NOT EXISTS qdooe_dealer_idx ON quotation_dealer_office_other_expenses (dealer_id);'
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.warn('Could not ensure quotation_dealer_office_other_expenses table', { message });
  }
};

/**
 * Resolves after DB auth + lightweight schema fixes. Server should await this before binding the port
 * so the first request never hits a missing-column error.
 */
export const sequelizeBootstrap = (async (): Promise<void> => {
  try {
    await sequelize.authenticate();
    await ensureQuotationProposalColumn();
    await ensureBankFeesColumns();
    await ensurePiMarkedUploadedColumns();
    await ensureIfscColumnsWide();
    await ensureInstallationReleaseColumns();
    await ensureProductUnitColumn();
    await ensureInstallationScheduledAtColumn();
    await ensureSystemKwColumn();
    await ensureInstallationTeamsSchema();
    await ensureUserAccessColumns();
    await ensureDealerRepresentativeColumns();
    await ensureUnifiedUserProfileColumns();
    await ensureSubvendorTables();
    await ensureOfficeOutsideTables();
    await ensureIncludeLithiumBatteryColumn();
    await ensurePaymentPhaseCollectDestinationColumn();
    await ensureCallingActionSourceColumns();
    await ensureCallingLeadFormColumns();
    await ensureCallingLeadSourceColumn();
    await ensureCallingFollowUpStageColumn();
    await ensureMetaWebhookEventsTable();
    await ensureMetaLeadAdsTable();
    await ensureMetaLeadFormAssignmentsTable();
    await ensureDeepcallCallReportsTable();
    await ensureDeepcallV2StoreTables();
    await ensureDeepcallAgentDealerTables();
    try {
      const { backfillDeepcallCallsIntoCalling } = await import('../utils/deepcall/callingImport');
      const imported = await backfillDeepcallCallsIntoCalling();
      logger.info('DeepCall calls added to dealer calling data', imported);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      logger.warn('Could not add DeepCall calls to dealer calling data', { message });
    }
    await ensureCreatedCallingAssignmentRemap();
    await ensureOldSheetSourcesDisabled();
    await ensureLoginOtpsTable();
    await ensureApprovalOtpsTable();
    await ensureApprovalOtpVerifiedColumns();
    await ensureSiteAdditionExpensesTable();
    await ensureDealerOfficeOtherExpensesTable();
    await ensureUserLocationPointsTable();
    await ensureEarthingWireColumns();
    await ensureQuotationLeadSourceColumn();
    await ensureConsentEmailSentColumns();
    await ensureFileLoginDealerEditAccessColumn();
    await ensureLoanCashStatusColumns();
    await ensureVisitMeterGeotagColumns();
    await ensureVisitOptionalQuotationColumns();
    await ensureUserNotificationsTable();
    await ensureCallingLeadDemapsTable();
    await ensureCallingLeadDemapHistoryTable();
    await ensureDemapListIndexes();
    await ensureDealerDueStatementsTable();
    await ensureDivisionsAndAccess();
    logger.info('PostgreSQL database connected successfully');
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    logger.error('Database connection error', {
      error: errorMessage,
      stack: error instanceof Error ? error.stack : undefined
    });
  }
})();
