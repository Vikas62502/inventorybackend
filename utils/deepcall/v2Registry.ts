/**
 * Deepcall V2.0 endpoint registry — https://developers.deepcall.com/docs/V2.0/
 *
 * Every documented endpoint is POST + JSON (auth injected server-side), except
 * Recording Direct Stream (GET, capability URL — intentionally not proxied).
 *
 * access:
 *   read  — lists / reports / lookups / export-job creation (admin, hr, calling_reports)
 *   write — creates, updates, deletes, live call control (admin only)
 */

export type DeepcallEndpointAccess = 'read' | 'write';

export type DeepcallEndpoint = {
  /** Public slug: `<group>/<action>` (lowercase, kebab-case, matches the docs URL). */
  slug: string;
  group: string;
  title: string;
  /** Exact upstream path. Case matters on Deepcall. */
  path: string;
  access: DeepcallEndpointAccess;
  /** Response may be a file (PDF / CSV) rather than JSON. */
  binary?: boolean;
};

const e = (
  group: string,
  title: string,
  path: string,
  access: DeepcallEndpointAccess,
  extra: { binary?: boolean } = {}
): DeepcallEndpoint => ({
  slug: `${group}/${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`,
  group,
  title,
  path,
  access,
  ...extra
});

export const DEEPCALL_V2_ENDPOINTS: readonly DeepcallEndpoint[] = [
  // Agent
  e('agent', 'CAD Unset', '/api/v2/Agent/unsetCad', 'write'),
  e('agent', 'CAD Set', '/api/v2/Agent/setCad', 'write'),
  e('agent', 'Live', '/api/v2/Agent/live', 'read'),
  e('agent', 'Update Agent Group Mapping', '/api/v2/Agent/updateAgentGroupMapping', 'write'),

  // Agent Dashboard
  e('agent-dashboard', 'Recent Calls', '/api/v2/agentDashboard/recentCalls', 'read'),
  e('agent-dashboard', 'Counter', '/api/v2/agentDashboard/counters', 'read'),
  e('agent-dashboard', 'Contact Info', '/api/v2/agentDashboard/contactInfo', 'read'),
  e('agent-dashboard', 'Notes Details', '/api/v2/agentDashboard/notesGet', 'read'),
  e('agent-dashboard', 'Notes Add', '/api/v2/agentDashboard/notesAdd', 'write'),

  // Agent Profile
  e('agent-profile', 'Set Web Ping Time', '/api/v2/agentProfile/setWebPingTime', 'write'),
  e('agent-profile', 'Check Agent Break', '/api/v2/agentProfile/agentOnBreak', 'read'),
  e('agent-profile', 'Check Agent Wrapup', '/api/v2/agentProfile/checkAgentInWrapUp', 'read'),

  // Analysis
  e('analysis', 'Call Analysis', '/api/v2/analysis/call', 'read'),
  e('analysis', 'Hits Analysis', '/api/v2/analysis/hits', 'read'),

  // Call Disposition Analysis
  e('call-disposition-analysis', 'Agent Stats', '/api/v2/callDispositionAnalysis/agentstats', 'read'),
  e('call-disposition-analysis', 'Call Stats', '/api/v2/callDispositionAnalysis/stats', 'read'),

  // Call Flow
  e('call-flow', 'List', '/api/v2/callFlow/list', 'read'),

  // Call Report
  e('call-report', 'Count', '/api/v2/CallReport/reportCount', 'read'),
  e('call-report', 'Call Detail', '/api/v2/CallReport/detail', 'read'),
  e('call-report', 'Excel Request', '/api/v2/CallReport/excelRequest', 'read'),
  e('call-report', 'Excel Request Bulk', '/api/v2/CallReport/exportCsvBulk', 'read'),
  e('call-report', 'Excel Request Title Change', '/api/v2/CallReport/changeTitle', 'write'),
  e('call-report', 'List', '/api/v2/CallReport/list', 'read'),
  e('call-report', 'Mask List', '/api/v2/CallReport/masklist', 'read'),
  e('call-report', 'PDF Download', '/api/v2/CallReport/downloadPdf', 'read', { binary: true }),

  // Contact
  e('contact', 'Add Contact', '/api/v2/AddContactApi/addContact', 'write'),
  e('contact', 'Delete Contact', '/api/v2/AddContactApi/deleteContact', 'write'),

  // Directory
  e('directory', 'Account Manager Get', '/api/v2/Directory/getAM', 'read'),
  e('directory', 'Account Manager Set', '/api/v2/Directory/setAM', 'write'),
  e('directory', 'Account Manager Unset', '/api/v2/Directory/unsetAm', 'write'),
  e('directory', 'Blacklist', '/api/v2/Directory/Blacklist', 'write'),
  e('directory', 'Create', '/api/v2/Directory/create', 'write'),
  e('directory', 'DNC Get', '/api/v2/Directory/getDnc', 'read'),
  e('directory', 'DNC Set', '/api/v2/Directory/setDnc', 'write'),
  e('directory', 'Fields Get', '/api/v2/Directory/getFields', 'read'),
  e('directory', 'Get Info', '/api/v2/Directory/getInfo', 'read'),
  e('directory', 'Update', '/api/v2/Directory/update', 'write'),
  e('directory', 'Search', '/api/v2/Directory/search', 'read'),
  e('directory', 'Sticky Set', '/api/v2/Directory/setSticky', 'write'),
  e('directory', 'Sticky Get', '/api/v2/Directory/getSticky', 'read'),
  e('directory', 'Sticky Remove', '/api/v2/Directory/removeSticky', 'write'),

  // Employee
  e('employee', 'Create', '/api/v2/Employee/Create', 'write'),
  e('employee', 'List', '/api/v2/Employee/List', 'read'),
  e('employee', 'Profile', '/api/v2/Employee/profile', 'read'),
  e('employee', 'Update', '/api/v2/Employee/update', 'write'),

  // Group
  e('group', 'Add', '/api/v2/Group/add', 'write'),
  e('group', 'Update', '/api/v2/Group/update', 'write'),
  e('group', 'Delete', '/api/v2/Group/delete', 'write'),
  e('group', 'List', '/api/v2/Group/list', 'read'),
  e('group', 'Group Agent Relation', '/api/v2/Group/getGroupAgentRelation', 'read'),

  // Masking
  e('masking', 'Set', '/api/v2/Masking/set', 'write'),
  e('masking', 'Unset', '/api/v2/Masking/unset', 'write'),

  // Overall Count
  e('overall-count', 'E-Counters', '/api/v2/overallCount/Ecounters', 'read'),

  // Queue
  e('queue', 'Count', '/api/v2/queue/count', 'read'),
  e('queue', 'Barging Call', '/api/v2/queue/bargingCall', 'write'),
  e('queue', 'Call Takeover', '/api/v2/queue/callTakeover', 'write'),

  // Role
  e('role', 'List', '/api/v2/role/list', 'read'),
  e('role', 'Add', '/api/v2/role/add', 'write'),
  e('role', 'Update', '/api/v2/role/update', 'write')
];

const BY_SLUG = new Map(DEEPCALL_V2_ENDPOINTS.map((ep) => [ep.slug, ep]));

export const findDeepcallEndpoint = (group: string, action: string): DeepcallEndpoint | undefined =>
  BY_SLUG.get(`${group}/${action}`.toLowerCase());
