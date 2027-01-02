// Must load before any module that reads process.env at import time (e.g. SMS).
import 'dotenv/config';
import express, { Application, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import zlib from 'zlib';
import path from 'path';
import swaggerUi from 'swagger-ui-express';
import { swaggerSpec } from './config/swagger';
import logger from './config/logger';
import { sequelizeBootstrap } from './config/sequelizeBootstrap';
import sequelize from './config/database';
import { attachRealtimeServer, closeRealtimeServer, emitLiveUiMutation } from './utils/realtime';
import { startMetaLeadAutoSyncCron } from './utils/metaLeadAutoSyncCron';
import { startDealerDueStatementCron } from './utils/dealerDueStatementCron';
import { startInstallationHoldCron } from './utils/installationHoldCron';
import dealerDueStatementRoutes from './routes/dealerDueStatementRoutes';
import { createGracefulShutdown } from './utils/gracefulShutdown';
import {
  startMetaLeadWebhookWorker,
  stopMetaLeadWebhookWorker
} from './utils/metaLeadAds/webhookLeadWorker';
import { sendSms } from './utils/otp/sms';
import {
  ApprovalOtpForbiddenError,
  ApprovalOtpNotFoundError,
  ApprovalOtpValidationError,
  listApprovalOtpAssignees,
  normalizePurpose,
  parseAssigneeAccess,
  sendApprovalOtp,
  verifyApprovalOtp,
  type OtpActor
} from './utils/otp/approvalOtp';
import {
  authenticate as authenticateQuotation,
  authorizeInstallerOrAdmin,
  authorizeMeteringOrAdmin
} from './middleware/authQuotation';
import { assignmentVisitorIdsForRequest } from './utils/assignableVisitors';
import { hasAdminPanelAccess, requireAnyAccess } from './utils/userAccess';
import { getMediaPresignUrl } from './controllers/mediaPresignController';
import { sendQuotationApprovalEmail, warmApprovalMailer } from './utils/emails/approvalemail';
import { warmProposalPdfBrowser } from './utils/emails/generateProposalPdf';
import Quotation from './models/Quotation';

// Import route (Inventory Systems)
import authRoutes from './routes/authRoutes';
import userRoutes from './routes/userRoutes';
import categoryRoutes from './routes/categoryRoutes';
import productRoutes from './routes/productRoutes';
import adminInventoryRoutes from './routes/adminInventoryRoutes';
import stockRequestRoutes from './routes/stockRequestRoutes';
import salesRoutes from './routes/salesRoutes';
import inventoryTransactionRoutes from './routes/inventoryTransactionRoutes';
import stockReturnRoutes from './routes/stockReturnRoutes';
import serialNumberRoutes from './routes/serialNumberRoutes';
import reviewRoutes from './routes/reviewRoutes';
import mapsRoutes from './routes/mapsRoutes';
import locationRoutes from './routes/locationRoutes';

// Import routes (Quotation System)
import quotationAuthRoutes from './routes/quotationAuthRoutes';
import dealerRoutes from './routes/dealerRoutes';
import customerRoutes from './routes/customerRoutes';
import quotationRoutes from './routes/quotationRoutes';
import visitRoutes from './routes/visitRoutes';
import notificationRoutes from './routes/notificationRoutes';
import visitorRoutes from './routes/visitorRoutes';
import adminRoutes from './routes/adminRoutes';
import configRoutes from './routes/configRoutes';
import accountManagerRoutes from './routes/accountManagerRoutes';
import accountManagementRoutes from './routes/accountManagementRoutes';
import dealerRequestRoutes from './routes/dealerRequestRoutes';
import installerRoutes from './routes/installerRoutes';
import baldevRoutes from './routes/baldevRoutes';
import hrLeadRoutes from './routes/hrLeadRoutes';
import meteringRoutes from './routes/meteringRoutes';
import metaWebhookRoutes from './routes/metaWebhookRoutes';
import metaLeadAdsRoutes from './routes/metaLeadAdsRoutes';
import deepcallWebhookRoutes from './routes/deepcallWebhookRoutes';
import { startDeepcallSyncScheduler } from './utils/deepcall/sync';
import { bumpListCacheVersion, listCacheFamiliesToBump } from './utils/redisListCache';
import { isClusterLeader } from './utils/clusterBus';
import { enqueueJob, registerJob, startJobQueue, stopJobQueue } from './utils/jobQueue';
import { dbRouting } from './middleware/dbRouting';
import { closeShards } from './config/shards';
import deepcallRoutes from './routes/deepcallRoutes';

const app: Application = express();
const PORT = process.env.PORT || 3000;
app.disable('x-powered-by');

const getApiDomain = (requestPath: string): string => {
  const cleanPath = requestPath.split('?')[0];
  if (!cleanPath.startsWith('/api/')) return 'system';
  const segments = cleanPath.replace(/^\/api\//, '').split('/').filter(Boolean);
  return segments[0] || 'system';
};

const getActor = (req: Request): { id?: string; role?: string; username?: string } => {
  const actor = (req as any).user || (req as any).dealer || (req as any).visitor;
  if (!actor) return {};
  return {
    id: actor.id,
    role: actor.role,
    username: actor.username
  };
};

// Middleware
const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:5173', 'http://localhost:3000', 'http://localhost:3050', 'http://localhost:3001', 'http://43.204.133.228:3051', 'http://43.204.133.228:3050', 'http://localhost:3002', 'http://localhost:3003','http://quotation.chairbordsolar.com', 'http://api.inventory.chairbordsolar.com', 'https://api.inventory.chairbordsolar.com', 'https://inventory.chairbordsolar.com', 'http://43.204.133.228:3052','https://quotation.chairbordsolar.com','http://192.168.1.25:3000','http://192.0.0.2:3000', 'http://192.168.1.47:3000', 'https://chairbord-solar-reviews.vercel.app','http://187.127.158.150:3051','https://crm.chairbordsolar.com'];
app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (like mobile apps or curl request)
    if (!origin) return callback(null, true);

    if (allowedOrigins.includes(origin)) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  },
  credentials: true,
  // Browsers reuse the preflight answer instead of sending OPTIONS before each call.
  maxAge: 7200
}));
// Meta Lead Ads webhooks need the exact raw bytes for X-Hub-Signature-256.
// Mounted before JSON parsing so other routes keep the existing body parsers.
app.use(
  '/api/webhooks/meta',
  express.raw({ type: () => true, limit: '2mb' }),
  metaWebhookRoutes
);

// Increase body parser limits to handle larger payloads
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));
app.use((req: Request, res: Response, next: NextFunction) => {
  const accept = String(req.headers['accept-encoding'] || '');
  if (!accept.includes('gzip')) {
    next();
    return;
  }
  const originalJson = res.json.bind(res);
  res.json = ((body: unknown) => {
    if (res.headersSent) return originalJson(body);
    const payload = JSON.stringify(body);
    if (payload === undefined) return originalJson(body);
    if (payload.length < 1024) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.send(payload);
    }
    zlib.gzip(payload, { level: 5 }, (error, compressed) => {
      if (error || res.headersSent) {
        originalJson(body);
        return;
      }
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.send(compressed);
    });
    return res;
  }) as Response['json'];
  next();
});

// Deepcall Push Report Webhook — must respond plain text GODBLESSYOU (panel verify + reports).
app.use('/api/webhooks/deepcall', deepcallWebhookRoutes);

// Serve uploaded files
app.use('/uploads', express.static(path.join(__dirname, 'uploads'), { maxAge: '1d' }));

// Swagger UI
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec, {
  customCss: '.swagger-ui .topbar { display: none }',
  customSiteTitle: 'Chairbord Solar Inventory API Documentation'
}));

// Swagger JSON endpoint (for API collection tools like Postman, Insomnia)
app.get('/api-docs.json', (_: Request, res: Response) => {
  res.setHeader('Content-Type', 'application/json');
  res.send(swaggerSpec);
});

// Health check route
app.get('/health', (_: Request, res: Response) => {
  res.json({ status: 'OK', message: 'Server is running' });
});

// Global request instrumentation + backend-wide websocket mutation stream
app.use((req: Request, res: Response, next: NextFunction) => {
  const start = Date.now();
  const requestPath = req.originalUrl || req.url;
  const domain = getApiDomain(requestPath);

  res.on('finish', () => {
    const duration = Date.now() - start;
    if (process.env.HTTP_REQUEST_LOGGING !== 'false') {
      logger.info('HTTP Request', {
        method: req.method,
        url: requestPath,
        statusCode: res.statusCode,
        duration: `${duration}ms`,
        ip: req.ip,
        userAgent: req.get('user-agent')
      });
    }

    emitLiveUiMutation({
      method: req.method,
      path: requestPath,
      domain,
      statusCode: res.statusCode,
      timestamp: new Date().toISOString(),
      actor: getActor(req)
    });

    const cacheFamilies = res.statusCode < 400 ? listCacheFamiliesToBump(req.method, requestPath) : [];
    if (cacheFamilies.length > 0) {
      void bumpListCacheVersion(cacheFamilies);
    }
  });

  next();
});

app.use(dbRouting);

// API Routes (Inventory System) - Separate login endpoint
app.use('/api/inventory-auth', authRoutes); // /api/inventory-auth/login for Inventory System (legacy, also works via /api/auth/login)

// API Routes (Quotation System) - Universal login endpoint
app.use('/api/auth', quotationAuthRoutes); // /api/auth/login works for BOTH systems (checks dealers/visitors first, then users)
app.use('/api/public/dealer-due-statements', dealerDueStatementRoutes);
app.use('/api/dealers', dealerRoutes);
app.use('/api/customers', customerRoutes);
app.use('/api/quotations', quotationRoutes);
app.use('/api/visits', visitRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/visitors', visitorRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/admin/account-managers', accountManagerRoutes);
app.use('/api/account-management', accountManagementRoutes);

/** §DE — FE resolvePublicOpenMediaUrl fallback for private visit / media keys. */
app.get('/api/media/presign-url', authenticateQuotation, getMediaPresignUrl);
app.get('/api/files/presigned-url', authenticateQuotation, getMediaPresignUrl);

app.use('/api/config', configRoutes);
app.use('/api/dealer-requests', dealerRequestRoutes);
app.use('/api/installer', installerRoutes);
app.use('/api/baldev', baldevRoutes);
app.use('/api/hr', hrLeadRoutes);
app.use('/api/meta', metaLeadAdsRoutes);
app.use('/api/deepcall', deepcallRoutes);
app.use('/api/metering', meteringRoutes);
app.use('/api/users', userRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/products', productRoutes);
app.use('/api/admin-inventory', adminInventoryRoutes);
app.use('/api/stock-requests', stockRequestRoutes);
app.use('/api/sales', salesRoutes);
app.use('/api/inventory-transactions', inventoryTransactionRoutes);
app.use('/api/stock-returns', stockReturnRoutes);
app.use('/api/serial-numbers', serialNumberRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/maps', mapsRoutes);
app.use('/api/location', locationRoutes);

/**
 * @swagger
 * /api/send-sms:
 *   post:
 *     summary: Send ChairBord OTP SMS
 *     description: Sends a DLT-registered OTP SMS via the ChairBord 2FA_AUTH template.
 *     tags: [SMS]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - mobileNumber
 *               - message
 *               - otpNumber
 *             properties:
 *               mobileNumber:
 *                 type: string
 *                 description: Recipient mobile number (10 digits)
 *                 example: "9876543210"
 *               message:
 *                 type: string
 *                 description: Context label inserted into the SMS template (e.g. login / wallet top-up)
 *                 example: "Wallet TOP UP 2FA"
 *               otpNumber:
 *                 type: string
 *                 description: OTP value to send
 *                 example: "123456"
 *     responses:
 *       200:
 *         description: SMS accepted for delivery
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: SMS sent successfully
 *       400:
 *         description: Missing or invalid request body
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       500:
 *         description: SMS provider / configuration error
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
app.post('/api/send-sms', (req: Request, res: Response) => {
  const { mobileNumber, message, otpNumber } = req.body;
  void sendSms(mobileNumber, message, otpNumber, '2FA_AUTH');
  res.json({ success: true, message: 'SMS sent successfully' });
});

/**
 * @swagger
 * /api/send-approval-email:
 *   post:
 *     summary: Send quotation approval email with proposal PDF
 *     description: |
 *       Loads the quotation by `quotationId`, builds the Solar Installation Proposal PDF from that
 *       quotation (same 3-page layout as the frontend download), and emails it from connect@chairbord.com.
 *       Email body details (customer, system, pricing) also come from that quotation id.
 *     tags: [Email]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required:
 *               - quotationId
 *             properties:
 *               quotationId:
 *                 type: string
 *                 description: Quotation id used to build the PDF and email content
 *                 example: "QT-5MXYEQ"
 *               to:
 *                 type: string
 *                 format: email
 *                 description: Optional override; defaults to customer.email on the quotation
 *                 example: "customer@example.com"
 *               kind:
 *                 type: string
 *                 enum: [consent, approved]
 *                 description: consent = file-login proposal/consent email; approved = after admin approve
 *                 example: consent
 *               cc:
 *                 oneOf:
 *                   - type: string
 *                   - type: array
 *                     items:
 *                       type: string
 *                 description: Optional CC address(es)
 *     responses:
 *       200:
 *         description: Approval email sent
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                   example: true
 *                 message:
 *                   type: string
 *                   example: Approval email sent successfully
 *                 data:
 *                   type: object
 *                   properties:
 *                     messageId:
 *                       type: string
 *                       example: "<abc@mail.gmail.com>"
 *                     to:
 *                       type: string
 *                       example: "customer@example.com"
 *                     quotationId:
 *                       type: string
 *                       example: "QT-5MXYEQ"
 *       400:
 *         description: Missing quotationId / invalid email / quotation has no customer email
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       404:
 *         description: Quotation not found (when resolving customer email)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 *       500:
 *         description: Mail / PDF generation error
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
type ApprovalEmailJob = {
  quotationId: string;
  to?: string;
  cc?: string | string[];
  kind: 'consent' | 'approved';
};

registerJob<ApprovalEmailJob>('approval-email', async ({ quotationId, to, cc, kind }) => {
  const result = await sendQuotationApprovalEmail({ quotationId, to, cc, kind });
  // §CG — stamp consent even when send is async (Admin Actions "Done").
  if (kind !== 'consent') return;
  try {
    await Quotation.update(
      {
        consentEmailSentAt: new Date(),
        consentEmailSentTo: result.to
      },
      { where: { id: quotationId } }
    );
  } catch (stampErr) {
    const stampMsg = stampErr instanceof Error ? stampErr.message : String(stampErr);
    logger.warn('Could not stamp consentEmailSentAt (background)', {
      quotationId,
      message: stampMsg
    });
  }
});

app.post('/api/send-approval-email', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const quotationId = String(body.quotationId ?? body.quotation_id ?? '').trim();
    if (!quotationId) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'quotationId is required' }
      });
      return;
    }

    const toOverride = String(body.to ?? body.email ?? '').trim();
    const kindRaw = String(body.kind ?? body.purpose ?? '').trim().toLowerCase();
    const kind = kindRaw === 'consent' ? 'consent' : 'approved';
    // Default: respond immediately and send in background (PDF+Gmail was blocking the UI for 20-60s).
    // Pass wait=true if the client needs the actual Gmail messageId.
    const waitForSend =
      body.wait === true ||
      body.wait === 'true' ||
      body.sync === true ||
      body.sync === 'true';

    if (!waitForSend) {
      res.json({
        success: true,
        message: 'Approval email queued',
        data: { quotationId, queued: true, kind }
      });
      void enqueueJob<ApprovalEmailJob>('approval-email', {
        quotationId,
        to: toOverride || undefined,
        cc: body.cc as string | string[] | undefined,
        kind
      }).catch((error) => {
        const message = error instanceof Error ? error.message : 'Failed to queue approval email';
        logger.error('Send approval email failed (background)', { error: message, quotationId });
      });
      return;
    }

    const result = await sendQuotationApprovalEmail({
      quotationId,
      to: toOverride || undefined,
      cc: body.cc as string | string[] | undefined,
      kind
    });

    // §CG — Admin Actions "Done" for consent email (not tied to file-login save).
    if (kind === 'consent') {
      try {
        await Quotation.update(
          {
            consentEmailSentAt: new Date(),
            consentEmailSentTo: result.to
          },
          { where: { id: quotationId } }
        );
      } catch (stampErr) {
        const stampMsg = stampErr instanceof Error ? stampErr.message : String(stampErr);
        logger.warn('Could not stamp consentEmailSentAt', { quotationId, message: stampMsg });
      }
    }

    res.json({
      success: true,
      message: 'Approval email sent successfully',
      data: {
        messageId: result.messageId,
        to: result.to,
        quotationId: result.quotationId,
        ...(kind === 'consent'
          ? {
              consentEmailSent: true,
              consentEmailSentAt: new Date().toISOString(),
              consentEmailSentTo: result.to
            }
          : {})
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to send approval email';
    const notFound = /not found/i.test(message);
    const badRequest =
      /required|recipient email|customer\.email/i.test(message) || /quotationId/i.test(message);
    logger.error('Send approval email failed', { error: message });
    res.status(notFound ? 404 : badRequest ? 400 : 500).json({
      success: false,
      error: {
        code: notFound ? 'RES_001' : badRequest ? 'VAL_001' : 'SYS_001',
        message
      }
    });
  }
});

/** Run express-style middlewares inline; resolves false if one already responded. */
const runMiddlewares = async (
  req: Request,
  res: Response,
  chain: Array<(req: Request, res: Response, next: NextFunction) => unknown>
): Promise<boolean> => {
  for (const mw of chain) {
    let advanced = false;
    await mw(req, res, () => {
      advanced = true;
    });
    if (!advanced) return false;
  }
  return true;
};

/**
 * §CU / §CV / §CW / §DC — purposes that need a login:
 *   metering_step            → admin / Metering access
 *   installation_submit      → admin / Installation access
 *   visit_action             → any authenticated user (caller must be the visit's visitor, or admin)
 *   accounts_profit_unlock   → admin / Accounts access (account-management)
 * approve / file_login_unlock stay open exactly as before.
 * Returns false (and has already responded) when auth fails.
 */
const authorizeAccountsOrAdmin = requireAnyAccess(['admin', 'accounts']);
const authorizeQuotationsOrAdmin = requireAnyAccess(['admin', 'admin_quotations']);

const requireOtpPurposeAuth = (
  purpose: ReturnType<typeof normalizePurpose>,
  req: Request,
  res: Response
): Promise<boolean> => {
  if (purpose === 'metering_step') {
    return runMiddlewares(req, res, [authenticateQuotation, authorizeMeteringOrAdmin]);
  }
  if (purpose === 'installation_submit') {
    return runMiddlewares(req, res, [authenticateQuotation, authorizeInstallerOrAdmin]);
  }
  if (purpose === 'visit_action') {
    return runMiddlewares(req, res, [authenticateQuotation]);
  }
  if (purpose === 'accounts_profit_unlock') {
    return runMiddlewares(req, res, [authenticateQuotation, authorizeAccountsOrAdmin]);
  }
  if (purpose === 'customer_transfer') {
    return runMiddlewares(req, res, [authenticateQuotation, authorizeQuotationsOrAdmin]);
  }
  return Promise.resolve(true);
};

const otpActorFromReq = (req: Request): OtpActor => ({
  ids: assignmentVisitorIdsForRequest(req),
  isAdmin: hasAdminPanelAccess(req)
});

const approvalOtpErrorStatus = (error: unknown, message: string): number => {
  if (error instanceof ApprovalOtpValidationError) return 400;
  if (error instanceof ApprovalOtpForbiddenError) return 403;
  if (error instanceof ApprovalOtpNotFoundError) return 404;
  return /not found/i.test(message) ? 404 : 400;
};

const approvalOtpErrorCode = (status: number, message: string): string => {
  if (status === 404) return 'RES_001';
  if (status === 403) return 'AUTH_004';
  if (/ACCOUNTS-SITE-PROFIT/i.test(message)) return 'VAL_OTP_SCOPE';
  return 'VAL_001';
};


const sendAssignees = async (access: unknown, req: Request, res: Response): Promise<void> => {
  try {
    const accessKey = parseAssigneeAccess(access);
    const ok = await runMiddlewares(
      req,
      res,
      [authenticateQuotation, accessKey === 'installation' ? authorizeInstallerOrAdmin : authorizeMeteringOrAdmin]
    );
    if (!ok) return;
    const assignees = await listApprovalOtpAssignees(accessKey);
    res.json({ success: true, assignees, data: { assignees } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load assignees';
    if (error instanceof ApprovalOtpValidationError) {
      res.status(400).json({ success: false, error: { code: 'VAL_001', message } });
      return;
    }
    logger.error('List approval OTP assignees failed', { error: message });
    res.status(500).json({ success: false, error: { code: 'SYS_001', message } });
  }
};

/**
 * @swagger
 * /api/approval-otp/assignees:
 *   get:
 *     summary: Active users with an access checkbox + mobile (OTP recipients)
 *     tags: [SMS]
 *     parameters:
 *       - in: query
 *         name: access
 *         required: true
 *         schema: { type: string, enum: [installation, metering] }
 *     responses:
 *       200:
 *         description: "{ success, assignees, data: { assignees: [{ id, username, firstName, lastName, mobile }] } }"
 *       400:
 *         description: Unknown access
 */
app.get('/api/approval-otp/assignees', (req: Request, res: Response) =>
  sendAssignees(req.query.access, req, res)
);

/** Alias of /assignees?access=metering (§90). */
app.get('/api/approval-otp/metering-assignees', (req: Request, res: Response) =>
  sendAssignees('metering', req, res)
);

/**
 * @swagger
 * /api/approval-otp/send:
 *   post:
 *     summary: Send 4-digit approval OTP SMS
 *     description: |
 *       Generates a random 4-digit OTP, stores it for the quotation (30 minutes),
 *       replaces any previous OTP for that quotation, and SMS to Kamlesh / Sunil / HR.
 *       Default recipient is Kamlesh Sir (8210554718).
 *     tags: [SMS]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [quotationId]
 *             properties:
 *               quotationId:
 *                 type: string
 *                 example: QT-5MXYEQ
 *               recipient:
 *                 type: string
 *                 enum: [kamlesh, sunil, hr]
 *                 default: kamlesh
 *               purpose:
 *                 type: string
 *                 enum: [approve, file_login_unlock, metering_step, installation_submit, visit_action, accounts_profit_unlock]
 *                 default: approve
 *                 description: Unknown purposes return 400 (never default to approve)
 *               otpPurpose:
 *                 type: string
 *                 description: Alias of purpose (FE sends both)
 *               recipientUserId:
 *                 type: string
 *                 description: Required with purpose=metering_step|installation_submit and recipient=assignee. Mobile is read from the DB, never from the request.
 *               stepLabel:
 *                 type: string
 *                 description: Step name shown in the customer timeline (alias step_label), e.g. "Move to WCC Pending"
 *               visitId:
 *                 type: string
 *                 description: Required with purpose=visit_action (recipient = the visit's visitor).
 *     responses:
 *       200:
 *         description: OTP stored and SMS accepted
 *       400:
 *         description: Validation error
 *       404:
 *         description: Quotation not found
 */
app.post('/api/approval-otp/send', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const purpose = normalizePurpose(body.purpose ?? body.otpPurpose);
    const visitId = String(body.visitId ?? body.visit_id ?? '').trim();
    // visit_action may omit quotationId (FE falls back to the visit id).
    const quotationId =
      String(body.quotationId ?? body.quotation_id ?? '').trim() ||
      (purpose === 'visit_action' ? visitId : '');
    if (!quotationId) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'quotationId is required' }
      });
      return;
    }
    if (!(await requireOtpPurposeAuth(purpose, req, res))) return;
    const result = await sendApprovalOtp({
      quotationId,
      visitId: visitId || undefined,
      visitAction: body.visitAction != null ? String(body.visitAction) : undefined,
      stepLabel:
        body.stepLabel != null || body.step_label != null
          ? String(body.stepLabel ?? body.step_label)
          : undefined,
      actor: otpActorFromReq(req),
      recipient: String(body.recipient ?? body.to ?? 'kamlesh'),
      recipientUserId:
        body.recipientUserId != null || body.recipient_user_id != null
          ? String(body.recipientUserId ?? body.recipient_user_id)
          : undefined,
      recipientUsername:
        body.recipientUsername != null ? String(body.recipientUsername) : undefined,
      mobileNumber:
        body.mobileNumber != null || body.mobile_number != null
          ? String(body.mobileNumber ?? body.mobile_number)
          : undefined,
      purpose: body.purpose != null ? String(body.purpose) : undefined,
      otpPurpose: body.otpPurpose != null ? String(body.otpPurpose) : undefined,
      dealerId:
        body.dealerId != null || body.dealer_id != null
          ? String(body.dealerId ?? body.dealer_id)
          : undefined
    });
    res.json({
      success: true,
      message: `OTP sent to ${result.recipientLabel}`,
      data: {
        quotationId: result.quotationId,
        recipient: result.recipientKey,
        recipientUserId: result.recipientUserId,
        visitId: result.visitId,
        recipientLabel: result.recipientLabel,
        mobileNumber: result.mobileNumber,
        expiresAt: result.expiresAt,
        purpose: result.purpose
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to send approval OTP';
    const status = approvalOtpErrorStatus(error, message);
    logger.error('Send approval OTP failed', { error: message });
    res.status(status).json({
      success: false,
      error: { code: approvalOtpErrorCode(status, message), message }
    });
  }
});

/**
 * @swagger
 * /api/approval-otp/verify:
 *   post:
 *     summary: Verify approval OTP
 *     description: |
 *       Checks the 4-digit OTP against the database for the quotation.
 *       On success the OTP row is erased. Expired OTPs (30 min) are erased.
 *     tags: [SMS]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [quotationId, otp]
 *             properties:
 *               quotationId:
 *                 type: string
 *               otp:
 *                 type: string
 *                 example: "4821"
 *               purpose:
 *                 type: string
 *                 enum: [approve, file_login_unlock, metering_step, installation_submit, visit_action, accounts_profit_unlock]
 *                 default: approve
 *               otpPurpose:
 *                 type: string
 *                 description: Alias of purpose
 *     responses:
 *       200:
 *         description: OTP verified and cleared
 *       400:
 *         description: Incorrect / expired / missing OTP
 */
app.post('/api/approval-otp/verify', async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as Record<string, unknown>;
    const verifyPurpose = normalizePurpose(body.purpose ?? body.otpPurpose);
    const verifyVisitId = String(body.visitId ?? body.visit_id ?? '').trim();
    const quotationId =
      String(body.quotationId ?? body.quotation_id ?? '').trim() ||
      (verifyPurpose === 'visit_action' ? verifyVisitId : '');
    const otp = String(body.otp ?? body.otpNumber ?? '').trim();
    if (!quotationId) {
      res.status(400).json({
        success: false,
        error: { code: 'VAL_001', message: 'quotationId is required' }
      });
      return;
    }
    if (!(await requireOtpPurposeAuth(verifyPurpose, req, res))) return;
    const result = await verifyApprovalOtp({
      quotationId,
      visitId: verifyVisitId || undefined,
      actor: otpActorFromReq(req),
      otp,
      purpose: body.purpose != null ? String(body.purpose) : undefined,
      otpPurpose: body.otpPurpose != null ? String(body.otpPurpose) : undefined
    });
    res.json({
      success: true,
      message: 'OTP verified',
      data: {
        quotationId: result.quotationId,
        verified: true,
        purpose: result.purpose,
        recipient: result.recipientKey,
        recipientKey: result.recipientKey,
        recipientUserId: result.recipientUserId,
        visitId: result.visitId,
        recipientLabel: result.recipientLabel,
        mobileNumber: result.mobileNumber
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to verify OTP';
    logger.error('Verify approval OTP failed', { error: message });
    const status = approvalOtpErrorStatus(error, message);
    const code =
      /ACCOUNTS-SITE-PROFIT/i.test(message)
        ? 'VAL_OTP_SCOPE'
        : status === 400
          ? 'VAL_OTP'
          : status === 403
            ? 'AUTH_004'
            : 'RES_001';
    res.status(status).json({
      success: false,
      error: { code, message }
    });
  }
});

// 404 handler res
app.use((_: Request, res: Response) => {
  res.status(404).json({ error: 'Route not found' });
});

// Error handler
app.use((err: Error, _req: Request, res: Response, _next: NextFunction): void => {
  const storageCode = (err as { code?: string }).code;
  if (storageCode === 'SYS_STORAGE') {
    const status = (err as { status?: number }).status || 503;
    const hint = (err as { storageHint?: string }).storageHint;
    logger.error('File storage error', {
      message: err.message,
      status,
      hint
    });
    res.status(status).json({
      success: false,
      error: {
        code: 'SYS_STORAGE',
        message: err.message || 'File storage is not configured or unavailable.',
        ...(hint ? { hint } : {})
      }
    });
    return;
  }

  const status = (err as any).status || 500;
  const errorMessage = err.message || 'Internal server error';

  // Handle payload too large error specifically
  if (status === 413 || errorMessage.includes('request entity too large') || errorMessage.includes('PayloadTooLargeError')) {
    logger.error('Request payload too large', {
      error: errorMessage,
      status: 413
    });
    
    res.status(413).json({
      success: false,
      error: {
        code: 'VAL_003',
        message: 'Request payload too large. Maximum size is 50MB.'
      }
    });
    return;
  }

  logger.error('Unhandled error', {
    error: errorMessage,
    stack: err.stack,
    status
  });

  res.status(status).json({
    success: false,
    error: {
      code: status === 500 ? 'SYS_001' : 'ERR_001',
      message: errorMessage
    }
  });
});

// Start HTTP + WebSocket server after DB is ready (avoids 500s when schema lags the Sequelize )
const httpServer = attachRealtimeServer(app, allowedOrigins);
void sequelizeBootstrap.then(() => {
  const listenPort = Number(PORT) || 3000;
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  httpServer.listen(listenPort, process.env.CLUSTER_WORKER_INDEX ? '127.0.0.1' : '0.0.0.0', () => {
    process.send?.({ __ready: true });
    startJobQueue();
    logger.info('Server started', {
      port: listenPort,
      environment: process.env.NODE_ENV || 'development',
      apiBaseUrl: `http://localhost:${listenPort}/api`,
      swaggerUrl: `http://localhost:${listenPort}/api-docs`,
      websocketPath: `http://localhost:${listenPort}/socket.io`
    });
    // Scheduled jobs run once, on the first worker only.
    if (!isClusterLeader()) return;
    // Meta Lead Ads: webhook queue + recovery sync. Sheet auto-sync is retired.
    startMetaLeadWebhookWorker();
    startMetaLeadAutoSyncCron();
    // Deepcall: pull employees / groups / roles / call logs and add new calls to calling data
    startDeepcallSyncScheduler();
    startDealerDueStatementCron();
    startInstallationHoldCron();
    // Pay Chrome launch and the Gmail TLS handshake now, not on the first approval email.
    void warmProposalPdfBrowser();
    void warmApprovalMailer();
  });
});

// docker stop sends SIGKILL after 10s; an event still running at the bound is left
// in 'processing' and returned to the queue by stale recovery on the next start.
createGracefulShutdown({
  timeoutMs: 9_000,
  log: {
    info: (message, meta) => logger.info(message, meta),
    warn: (message, meta) => logger.warn(message, meta),
    error: (message, meta) => logger.error(message, meta)
  },
  steps: [
    {
      name: 'meta-webhook-worker',
      timeoutMs: 6_000,
      run: async () => {
        const result = await stopMetaLeadWebhookWorker(5_500);
        logger.info('Meta leadgen webhook worker stopped', { result });
      }
    },
    { name: 'http-server', timeoutMs: 2_500, run: () => closeRealtimeServer(httpServer) },
    { name: 'job-queue', timeoutMs: 500, run: () => stopJobQueue(400) },
    { name: 'database', timeoutMs: 1_000, run: async () => { await closeShards(); await sequelize.close(); } }
  ]
}).register();


export default app;


