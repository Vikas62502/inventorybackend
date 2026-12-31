/** Dealer mobiles that receive DeepCall data for Harshita and Sanju. */
export const DEEPCALL_DEALER_MOBILES = ['9251005606', '7014814733'] as const;

/** Himani Sharma is not a DeepCall dealer. Her calls stay out of the DeepCall list. */
export const DEEPCALL_EXCLUDED_DEALER_MOBILES = ['9672120012'] as const;

const excludedMobileSql = DEEPCALL_EXCLUDED_DEALER_MOBILES.map((mobile) => `'${mobile}'`).join(', ');

const lastTenSql = (expr: string): string =>
  `right(regexp_replace(COALESCE(${expr}, ''), '[^0-9]', '', 'g'), 10)`;

/** Agents linked to a dealer who is excluded from DeepCall. */
export const DEEPCALL_EXCLUDED_AGENT_SQL = `SELECT ad.agent_id
  FROM deepcall_agent_dealers ad
  JOIN dealers d ON d.id = ad.dealer_id
 WHERE ${lastTenSql('d.mobile')} IN (${excludedMobileSql})`;

const excludedMasterAgentSql = (column: string): string =>
  `(${column} IS NULL OR ${column} NOT IN (${DEEPCALL_EXCLUDED_AGENT_SQL}))`;

const excludedAgentNumberSql = (payloadColumn: string): string =>
  `${lastTenSql(`${payloadColumn}->>'masterAgentNumber'`)} NOT IN (${excludedMobileSql})`;

/** Sequelize WHERE fragment for deepcall_call_reports rows that stay on the DeepCall list. */
export const DEEPCALL_VISIBLE_REPORT_SQL = `(${excludedMasterAgentSql('"master_agent"')} AND ${excludedAgentNumberSql('payload')})`;

/** Raw SQL WHERE fragment for deepcall_call_reports summary rows. */
export const DEEPCALL_VISIBLE_REPORT_RAW_SQL = `(${excludedMasterAgentSql('master_agent')} AND ${excludedAgentNumberSql('payload')})`;

export const isExcludedDeepcallMobile = (value: unknown): boolean => {
  const mobile = String(value ?? '').replace(/\D/g, '').slice(-10);
  return (DEEPCALL_EXCLUDED_DEALER_MOBILES as readonly string[]).includes(mobile);
};

export const isAllowedDeepcallDealerMobile = (value: unknown): boolean => {
  const mobile = String(value ?? '').replace(/\D/g, '').slice(-10);
  return (DEEPCALL_DEALER_MOBILES as readonly string[]).includes(mobile);
};
