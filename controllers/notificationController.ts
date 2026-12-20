import { Request, Response } from 'express';
import { Op } from 'sequelize';
import UserNotification from '../models/UserNotification';
import { formatUserNotification, notificationRecipientIds } from '../utils/userNotifications';
import { logError } from '../utils/loggerHelper';

export const listNotifications = async (req: Request, res: Response): Promise<void> => {
  try {
    const userIds = notificationRecipientIds(req);
    if (!userIds.length) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'User not authenticated' }
      });
      return;
    }

    const type = String(req.query.type || '').trim();
    const where: Record<string, unknown> = { userId: { [Op.in]: userIds } };
    if (type === 'visit' || type === 'new_lead' || type === 'follow_up') {
      where.type = type;
    }

    const rows = await UserNotification.findAll({
      where,
      order: [['createdAt', 'DESC']],
      limit: 50
    });
    const notifications = rows.map(formatUserNotification);
    const unreadCount = notifications.filter((row) => !row.read).length;
    const groups = {
      visits: notifications.filter((row) => row.type === 'visit'),
      newLeads: notifications.filter((row) => row.type === 'new_lead'),
      followUps: notifications.filter((row) => row.type === 'follow_up')
    };

    res.status(200).json({
      success: true,
      data: { notifications, unreadCount, groups },
      notifications,
      unreadCount,
      groups
    });
  } catch (error) {
    logError('List notifications error', error);
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};

export const markNotificationsRead = async (req: Request, res: Response): Promise<void> => {
  try {
    const userIds = notificationRecipientIds(req);
    if (!userIds.length) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'User not authenticated' }
      });
      return;
    }

    const notificationId = String(req.params.notificationId || req.body?.id || '').trim();
    const where: Record<string, unknown> = { userId: { [Op.in]: userIds }, read: false };
    if (notificationId && notificationId !== 'all') {
      where.id = notificationId;
    }

    const [updated] = await UserNotification.update({ read: true }, { where });
    res.status(200).json({ success: true, data: { updated }, updated });
  } catch (error) {
    logError('Mark notifications read error', error);
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};
