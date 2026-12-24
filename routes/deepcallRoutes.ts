import { redisGetCache } from '../middleware/redisGetCache';
import express, { Router } from 'express';
import { authenticate } from '../middleware/authQuotation';
import { requireAnyAccess } from '../utils/userAccess';
import {
  listEmployees,
  listReports,
  refreshEmployeeCache,
  reportsSummary,
  streamDeepcallRecording
} from '../controllers/deepcallController';
import { clickToCall, gateway, listCatalog } from '../controllers/deepcallGatewayController';
import {
  dbCallLogs,
  dbEmployees,
  dbGroups,
  dbRoles,
  listApiLogs,
  listSyncRuns,
  startSync
} from '../controllers/deepcallStoreController';
import { assignDeepcallAgent, getDeepcallAccount } from '../controllers/deepcallAccountController';

const router: Router = express.Router();

const authorizeDeepcall = requireAnyAccess(['admin', 'hr', 'calling_reports']);
// Dealers work the calling queue (access key "quotation"), so they may place Click-to-Call.
const authorizeClickToCall = requireAnyAccess(['admin', 'hr', 'quotation']);
const authorizeAdminOrHr = requireAnyAccess(['admin', 'hr']);
const authorizeDeepcallSync = requireAnyAccess(['admin', 'hr', 'calling_reports', 'quotation']);
const authorizeAdmin = requireAnyAccess(['admin']);

router.use(authenticate);
router.use(redisGetCache);

/**
 * @swagger
 * /api/deepcall/employees:
 *   get:
 *     summary: Deepcall employees (agents) — Employee/List proxy
 *     description: |
 *       Calls Deepcall `POST /api/v2/Employee/List` with server-side credentials
 *       (`DEEPCALL_USER_ID` + `DEEPCALL_TOKEN`, or `DEEPCALL_SSID`). `password` and `call_pass`
 *       are removed from every employee. `unique_id` is the agent id used as `masterAgent`
 *       in push reports.
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: query
 *         name: status
 *         schema: { type: string, enum: [active, inactive, deleted] }
 *       - in: query
 *         name: agentid
 *         schema: { type: string }
 *       - in: query
 *         name: groupid
 *         schema: { type: string }
 *       - in: query
 *         name: search_params
 *         description: JSON object, e.g. {"name":"John","email":"john@example.com"}
 *         schema: { type: string }
 *       - in: query
 *         name: page
 *         schema: { type: integer, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, default: 10, maximum: 500 }
 *       - in: query
 *         name: getAll
 *         schema: { type: boolean }
 *       - in: query
 *         name: quick
 *         schema: { type: boolean }
 *     responses:
 *       200:
 *         description: Employees + pagination
 *       400:
 *         description: Invalid parameters
 *       503:
 *         description: Deepcall credentials not configured (DC_001)
 *       502:
 *         description: Deepcall rejected the request (DC_003, includes deepcallCode)
 *   post:
 *     summary: Deepcall employees (agents) — same as GET, JSON body
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               status: { type: string, enum: [active, inactive, deleted] }
 *               agentid: { type: string }
 *               groupid: { type: string }
 *               search_params: { type: object }
 *               page: { type: integer }
 *               limit: { type: integer }
 *               getAll: { type: boolean }
 *               quick: { type: boolean }
 *           example:
 *             status: active
 *             search_params: { name: John }
 *             page: 1
 *             limit: 20
 *     responses:
 *       200:
 *         description: Employees + pagination
 */
router.get('/account', authorizeDeepcall, getDeepcallAccount);
router.put('/agents/:agentId/dealer', authorizeAdminOrHr, assignDeepcallAgent);

router.get('/employees', authorizeDeepcall, listEmployees);
router.post('/employees', authorizeDeepcall, listEmployees);

/**
 * @swagger
 * /api/deepcall/employees/refresh:
 *   post:
 *     summary: Reload the Deepcall employee cache used to name agents on reports
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Cache reloaded
 */
router.post('/employees/refresh', authorizeAdminOrHr, refreshEmployeeCache);

/**
 * @swagger
 * /api/deepcall/reports:
 *   get:
 *     summary: Stored Deepcall push reports with agent names (deepcall_call_reports + Employee list)
 *     description: |
 *       Reports received on `/api/webhooks/deepcall`. `masterAgent` is matched to the Deepcall
 *       employee `unique_id` and returned as `agent`. If Deepcall is unreachable the reports
 *       still load with `agent: null` and `agentsEnriched: false`.
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: cType, schema: { type: string, example: QC } }
 *       - { in: query, name: callStatus, schema: { type: integer } }
 *       - { in: query, name: masterAgent, schema: { type: integer } }
 *       - { in: query, name: cNumber, description: Digits substring match, schema: { type: string } }
 *       - { in: query, name: from, description: YYYY-MM-DD or ISO, schema: { type: string } }
 *       - { in: query, name: to, description: YYYY-MM-DD or ISO (date-only includes the whole day), schema: { type: string } }
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 20, maximum: 200 } }
 *       - { in: query, name: includePayload, description: Include the raw Deepcall JSON, schema: { type: boolean } }
 *       - { in: query, name: followUp, description: Only reports whose matched calling lead has a follow-up, schema: { type: boolean } }
 *     responses:
 *       200:
 *         description: Reports with customerName, leadSource, nextFollowUpAt, followUpStage, and pagination
 */
router.get('/reports', authorizeDeepcall, listReports);
router.get('/recordings/stream', streamDeepcallRecording);

/**
 * @swagger
 * /api/deepcall/reports/summary:
 *   get:
 *     summary: Per-agent call totals and talk time
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: cType, schema: { type: string } }
 *       - { in: query, name: from, schema: { type: string } }
 *       - { in: query, name: to, schema: { type: string } }
 *     responses:
 *       200:
 *         description: One row per masterAgent with named agent
 */
router.get('/reports/summary', authorizeDeepcall, reportsSummary);

/**
 * @swagger
 * /api/deepcall/v2:
 *   get:
 *     summary: Catalog of every proxied Deepcall V2.0 endpoint
 *     description: |
 *       Lists all 59 POST endpoints from https://developers.deepcall.com/docs/V2.0/ with their
 *       slug, upstream path and required access (`read` = admin/hr/calling_reports,
 *       `write` = admin only).
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     responses:
 *       200:
 *         description: Endpoint catalog + whether Deepcall credentials are configured
 */
router.get('/v2', authorizeDeepcall, listCatalog);

/**
 * @swagger
 * /api/deepcall/v2/{group}/{action}:
 *   post:
 *     summary: Call any Deepcall V2.0 endpoint (credentials injected server-side)
 *     description: |
 *       Generic gateway over the Deepcall V2.0 API. `{group}/{action}` is the docs URL slug,
 *       e.g. `call-report/list`, `call-report/count`, `call-report/call-detail`,
 *       `group/list`, `agent/live`, `queue/count`, `overall-count/e-counters`,
 *       `employee/profile`, `employee/create`, `role/list`. See `GET /api/deepcall/v2`.
 *
 *       The JSON body is forwarded as documented by Deepcall (do not send `ssid`, `userId`
 *       or `token` — they are always replaced by the server's credentials). `password`,
 *       `call_pass` and `token` are removed from every response. File endpoints
 *       (`call-report/pdf-download`) stream the file back.
 *
 *       **Access:** read endpoints → admin | hr | calling_reports. Write endpoints
 *       (create / update / delete / masking / barge / takeover) → admin only.
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - in: path
 *         name: group
 *         required: true
 *         schema: { type: string, example: call-report }
 *       - in: path
 *         name: action
 *         required: true
 *         schema: { type: string, example: list }
 *     requestBody:
 *       content:
 *         application/json:
 *           schema: { type: object }
 *           example:
 *             filter:
 *               dtGte: "2026-12-16 00:00:00"
 *               dtLte: "2026-12-16 23:59:59"
 *             sz: 50
 *             page: 0
 *     responses:
 *       200:
 *         description: "{ success: true, data: <Deepcall JSON> } or the streamed file"
 *       400:
 *         description: Invalid parameters (Deepcall 1000)
 *       403:
 *         description: Not allowed for this endpoint's access level
 *       404:
 *         description: Unknown endpoint slug
 *       502:
 *         description: Deepcall rejected the request (DC_003, includes deepcallCode)
 *       503:
 *         description: Deepcall credentials not configured (DC_001)
 */
router.post('/v2/:group/:action', gateway);

/**
 * @swagger
 * /api/deepcall/click-to-call:
 *   post:
 *     summary: Place a Deepcall Click-to-Call (API v3)
 *     description: |
 *       Calls `POST /api/v3/clickToCall/para`. Parameters are validated and whitelisted;
 *       credentials are injected server-side. Send `"mode": "developer"` to validate with
 *       Deepcall **without** placing a real call.
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [callFirst, customer, agentType]
 *             properties:
 *               callFirst: { type: string, enum: [customer, agent] }
 *               customer: { type: string, example: "9876543210" }
 *               agentType: { type: string, enum: [agent_number, agent_id, group_id] }
 *               agent_number: { type: string }
 *               agent_id: { type: integer }
 *               group_id: { type: integer }
 *               customerRingTime: { type: integer }
 *               agentRingTime: { type: integer }
 *               customerRetryCount: { type: integer, maximum: 3 }
 *               agentRetryCount: { type: integer, maximum: 3 }
 *               timeLimit: { type: integer }
 *               timeLimitHangup: { type: boolean }
 *               mode: { type: string, enum: [live, developer] }
 *           example:
 *             callFirst: agent
 *             customer: "9876543210"
 *             agentType: agent_id
 *             agent_id: 136
 *             mode: developer
 *     responses:
 *       200:
 *         description: "{ success, data: { callId, mode, raw } }"
 *       400:
 *         description: Invalid input or Deepcall CTC validation error (DC_CTC)
 *       503:
 *         description: Deepcall credentials not configured
 */
router.post('/click-to-call', authorizeClickToCall, clickToCall);

/**
 * @swagger
 * /api/deepcall/sync:
 *   post:
 *     summary: Pull Deepcall data into the database (employees, groups, roles, call logs)
 *     description: |
 *       Copies Deepcall V2.0 data into PostgreSQL (`deepcall_employees`, `deepcall_groups`,
 *       `deepcall_roles`, `deepcall_call_logs`) so the app keeps working from its own database.
 *       Upserts only — nothing is deleted locally. Passwords / tokens are never stored.
 *
 *       - Default: starts in the background and returns **202**; follow progress at `GET /api/deepcall/sync/runs`.
 *       - `wait: true`: waits and returns per-resource results (**200**, or **207** if any failed).
 *       - `call-logs` pulls `CallReport/list` for `from`..`to` (default: last `days` = 2 days, IST).
 *
 *       Set `DEEPCALL_SYNC_INTERVAL_MINUTES` to run this automatically.
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     requestBody:
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               resources:
 *                 type: array
 *                 items: { type: string, enum: [employees, groups, roles, call-logs] }
 *               from: { type: string, example: "2026-12-01" }
 *               to: { type: string, example: "2026-12-16" }
 *               days: { type: integer, example: 2 }
 *               maxPages: { type: integer, example: 100, description: "100 rows per page" }
 *               wait: { type: boolean, default: false }
 *           example:
 *             resources: [employees, groups, roles]
 *             wait: true
 *     responses:
 *       200: { description: All requested syncs succeeded (wait=true) }
 *       202: { description: Sync started in the background }
 *       207: { description: 'wait=true and at least one resource failed (see results[].error)' }
 *       400: { description: Invalid resources / dates }
 *       409: { description: Already running }
 *       503: { description: Deepcall credentials not configured (DC_001) }
 */
router.post('/sync', authorizeDeepcallSync, startSync);

/**
 * @swagger
 * /api/deepcall/sync/runs:
 *   get:
 *     summary: History of Deepcall syncs (status, rows fetched / saved, errors)
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: resource, schema: { type: string, enum: [employees, groups, roles, call-logs] } }
 *       - { in: query, name: status, schema: { type: string, enum: [running, success, failed] } }
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 20, maximum: 100 } }
 *     responses:
 *       200: { description: Runs + `configured` + currently `running` resources }
 */
router.get('/sync/runs', authorizeDeepcall, listSyncRuns);

/**
 * @swagger
 * /api/deepcall/db/employees:
 *   get:
 *     summary: Employees stored in the database (no Deepcall call)
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: q, description: Name / email / phone contains, schema: { type: string } }
 *       - { in: query, name: status, schema: { type: string, enum: [active, inactive, deleted] } }
 *       - { in: query, name: groupId, schema: { type: integer } }
 *       - { in: query, name: agentId, schema: { type: integer } }
 *       - { in: query, name: includePayload, schema: { type: boolean } }
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 20, maximum: 200 } }
 *     responses:
 *       200: { description: Employees + pagination }
 */
router.get('/db/employees', authorizeDeepcall, dbEmployees);

/**
 * @swagger
 * /api/deepcall/db/groups:
 *   get:
 *     summary: Groups stored in the database (no Deepcall call)
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: q, schema: { type: string } }
 *       - { in: query, name: includePayload, schema: { type: boolean } }
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 50, maximum: 200 } }
 *     responses:
 *       200: { description: Groups + pagination }
 */
router.get('/db/groups', authorizeDeepcall, dbGroups);

/**
 * @swagger
 * /api/deepcall/db/roles:
 *   get:
 *     summary: Roles stored in the database (no Deepcall call)
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: q, schema: { type: string } }
 *       - { in: query, name: includePayload, schema: { type: boolean } }
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 50, maximum: 200 } }
 *     responses:
 *       200: { description: Roles + pagination }
 */
router.get('/db/roles', authorizeDeepcall, dbRoles);

/**
 * @swagger
 * /api/deepcall/db/call-logs:
 *   get:
 *     summary: Call logs pulled from Deepcall CallReport/list, stored in the database
 *     description: |
 *       Filled by `POST /api/deepcall/sync` (`call-logs`) and by any `call-report/list` made through
 *       the gateway. Different from `/api/deepcall/reports`, which holds the push-webhook reports.
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: q, description: Call id / number / agent contains, schema: { type: string } }
 *       - { in: query, name: status, schema: { type: string } }
 *       - { in: query, name: agent, schema: { type: string } }
 *       - { in: query, name: customerNumber, schema: { type: string } }
 *       - { in: query, name: from, schema: { type: string, example: "2026-12-01" } }
 *       - { in: query, name: to, schema: { type: string, example: "2026-12-16" } }
 *       - { in: query, name: includePayload, description: Raw Deepcall row, schema: { type: boolean } }
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 20, maximum: 200 } }
 *     responses:
 *       200: { description: Call logs + pagination }
 */
router.get('/db/call-logs', authorizeDeepcall, dbCallLogs);

/**
 * @swagger
 * /api/deepcall/logs:
 *   get:
 *     summary: Audit log of Deepcall writes, exports and Click-to-Call (admin)
 *     description: Who called what, success / Deepcall error code, duration. Secrets are redacted.
 *     tags: [Deepcall]
 *     security:
 *       - bearerAuth: []
 *     parameters:
 *       - { in: query, name: slug, schema: { type: string, example: click-to-call } }
 *       - { in: query, name: success, schema: { type: boolean } }
 *       - { in: query, name: actorId, schema: { type: string } }
 *       - { in: query, name: from, schema: { type: string } }
 *       - { in: query, name: to, schema: { type: string } }
 *       - { in: query, name: includeBodies, schema: { type: boolean } }
 *       - { in: query, name: page, schema: { type: integer, default: 1 } }
 *       - { in: query, name: limit, schema: { type: integer, default: 20, maximum: 100 } }
 *     responses:
 *       200: { description: Log rows + pagination }
 */
router.get('/logs', authorizeAdmin, listApiLogs);

export default router;
