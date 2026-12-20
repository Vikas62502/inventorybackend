import { Router } from 'express';
import { authenticate } from '../middleware/authQuotation';
import { listNotifications, markNotificationsRead } from '../controllers/notificationController';

const router: Router = Router();

router.get('/', authenticate, listNotifications);
router.patch('/read-all', authenticate, markNotificationsRead);
router.patch('/:notificationId/read', authenticate, markNotificationsRead);

export default router;
