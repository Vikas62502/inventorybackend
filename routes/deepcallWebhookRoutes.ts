import express, { Router } from 'express';
import {
  receiveDeepcallWebhook,
  verifyDeepcallWebhook
} from '../controllers/deepcallWebhookController';

const router: Router = express.Router();

/**
 * @swagger
 * /api/webhooks/deepcall:
 *   get:
 *     summary: Deepcall webhook URL verification
 *     description: |
 *       Deepcall panel verifies this URL and activates the webhook only when the
 *       response body is exactly `GODBLESSYOU` (plain text).
 *     tags: [Webhooks - Deepcall]
 *     responses:
 *       200:
 *         description: Verification OK — body must be exactly GODBLESSYOU
 *         content:
 *           text/plain:
 *             schema:
 *               type: string
 *               example: GODBLESSYOU
 *   post:
 *     summary: Receive Deepcall push call report
 *     description: |
 *       Accepts Deepcall Push Report JSON. Upserts by `callId` into `deepcall_call_reports`.
 *       Always responds with plain text `GODBLESSYOU` on success so the panel stays active.
 *       Full payload is stored; indexed fields include callStatus, cType, cNumber, durations.
 *     tags: [Webhooks - Deepcall]
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/DeepcallPushReport'
 *           example:
 *             callId: knk1qft1161857267828372659
 *             callStatus: 3
 *             cType: QC
 *             campId: -1
 *             did: null
 *             userId: "87164080"
 *             cNumber: "919000012345"
 *             masterAgent: 136
 *             masterAgentNumber: "919782812345"
 *             firstAttended: agent
 *             talkDuration: 235
 *             lastFirstDuration: 247
 *             ivrSTime: "2021-04-16 17:00:50"
 *             ivrETime: "2021-04-16 17:04:45"
 *             ivrDuration: 235
 *             custAnswerDuration: 235
 *             agentOnCallDuration: 247
 *             HangupBySourceDetected: 0
 *             forward: "false"
 *             totalHoldDuration: 0
 *             exitCode: 18
 *             queueDuration: 0
 *             retry_count: 1
 *             ivrExecuteFlow: "#2,#3,#1,HANGUP"
 *             totalCreditsUsed:
 *               freeHit: 0
 *               paidHit: 0
 *               amount: 0
 *             ivrIdArr: [176]
 *             aH: [136]
 *             aAnsH: [136]
 *             nH: []
 *             recordings:
 *               - nodeid: "#3"
 *                 visitId: "1618572632763"
 *                 file: /202104/example_QC.wav
 *                 time: "2021-04-16 17:00:49"
 *             aHDetail:
 *               - CTC: null
 *                 agentId: 136
 *                 groupId: 0
 *                 status: answered
 *                 talkDuration: 235
 *                 agentNumber: "919782812345"
 *             nHDetail: []
 *     responses:
 *       200:
 *         description: Report accepted — body must be exactly GODBLESSYOU
 *         content:
 *           text/plain:
 *             schema:
 *               type: string
 *               example: GODBLESSYOU
 *       500:
 *         description: Persist failed (Deepcall may retry)
 *         content:
 *           application/json:
 *             schema:
 *               $ref: '#/components/schemas/ErrorResponse'
 */
router.get('/', verifyDeepcallWebhook);
router.post('/', receiveDeepcallWebhook);

export default router;
