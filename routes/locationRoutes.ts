import express, { Router } from 'express';
import { authenticate, authorizeAdmin } from '../middleware/authQuotation';
import { getAdminLocationDay, saveMyLocationPoints } from '../controllers/userLocationController';

const router: Router = express.Router();

router.use(authenticate);

/** Any logged-in user (dealer, account manager, team, visitor, inventory user) — own GPS points. */
router.post('/points', saveMyLocationPoints);

/** Admin — all users' road map for one IST day. */
router.get('/admin/day', authorizeAdmin, getAdminLocationDay);

export default router;
