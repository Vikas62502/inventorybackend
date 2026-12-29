import { redisGetCache } from '../middleware/redisGetCache';
import express, { Router, Request, Response, NextFunction } from 'express';
import { authenticate } from '../middleware/authQuotation';
import { downloadQuotationsExcel, getAccountManagementQuotations } from '../controllers/quotationController';
import { getAccountsPiUploadQueue } from '../controllers/accountsPiUploadQueueController';
import { canAccessSection, hasAdminPanelAccess } from '../utils/userAccess';
import { getAccountsDealerOfficeLeaser } from '../controllers/dealerLeaserController';

const router: Router = express.Router();

const authorizeAccountManagementPayments = (req: Request, res: Response, next: NextFunction): void => {
  const role = req.user?.role;
  const accessLike = {
    role: req.user?.role ?? req.dealer?.role,
    access: (req.user as any)?.access ?? (req.dealer as any)?.access,
    username: req.user?.username ?? req.dealer?.username
  };
  const allowed =
    role === 'account-management' ||
    role === 'admin' ||
    role === 'super-admin' ||
    role === 'super-admin-manager' ||
    hasAdminPanelAccess(req) ||
    canAccessSection(accessLike, 'accounts') ||
    // §DN — PI Upload tab queue without full Accounts grant
    canAccessSection(accessLike, 'pi_upload');
  if (!allowed) {
    res.status(403).json({
      success: false,
      error: { code: 'AUTH_004', message: 'Insufficient permissions' }
    });
    return;
  }
  next();
};

router.use(authenticate);
router.use(authorizeAccountManagementPayments);
router.use(redisGetCache);

router.get('/quotations', getAccountManagementQuotations);
router.get('/dealer-office-leaser', getAccountsDealerOfficeLeaser);
router.get('/payments/export', downloadQuotationsExcel);
/** §DD — lean PI Upload tab queue (sent-to-installer ∪ sent-to-outside). */
router.get('/pi-upload-queue', getAccountsPiUploadQueue);

export default router;
