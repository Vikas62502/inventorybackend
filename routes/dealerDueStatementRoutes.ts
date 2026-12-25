import express, { Router } from 'express';
import {
  getLockedDealerDueStatement,
  unlockDealerDueStatement
} from '../controllers/dealerDueStatementController';

const router: Router = express.Router();

router.get('/:dealerId/:date/:token', getLockedDealerDueStatement);
router.post('/:dealerId/:date/:token/unlock', unlockDealerDueStatement);
router.get('/:token', getLockedDealerDueStatement);
router.post('/:token/unlock', unlockDealerDueStatement);

export default router;
