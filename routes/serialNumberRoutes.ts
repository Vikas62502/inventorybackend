import { redisGetCache } from '../middleware/redisGetCache';
import express, { Router } from 'express';
import { searchSerialNumber, deleteSerialNumber, listSerialNumbers } from '../controllers/serialNumberController';
import { authenticate, authorizeProductManagement } from '../middleware/auth';

const router: Router = express.Router();

// All routes require authentication
router.use(authenticate);
router.use(redisGetCache);

router.get('/', listSerialNumbers);
router.get('/search', searchSerialNumber);
router.delete('/:id', authorizeProductManagement, deleteSerialNumber);

export default router;
