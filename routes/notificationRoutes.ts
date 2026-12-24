import { Router } from 'express';
import { authenticate } from '../middleware/authQuotation';
import { redisGetCache } from '../middleware/redisGetCache';
import { listNotifications, markNotificationsRead } from '../controllers/notificationController';

const router: Router = Router();

router.get('/', authenticate, redisGetCache, listNotifications);
router.patch('/read-all', authenticate, markNotificationsRead);
router.patch('/:notificationId/read', authenticate, markNotificationsRead);

export default router;
