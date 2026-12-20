import UserNotification, { type UserNotificationType } from '../models/UserNotification';

type VisitNotificationSource = {
  action: string;
  visitId: string;
  dealerId: string;
  assigneeIds: string[];
  previousAssigneeIds?: string[];
  customerName?: string;
  customerMobile?: string;
  visitDate?: string;
  visitTime?: string;
  location?: string;
  bookingMessage: string;
  title: string;
  notifiedAt: string;
};

export const notificationRecipientIds = (req: {
  visitor?: { id?: string } | null;
  dealer?: { id?: string } | null;
  user?: { id?: string } | null;
}): string[] =>
  [...new Set([req.visitor?.id, req.dealer?.id, req.user?.id].map((id) => String(id || '').trim()).filter(Boolean))];

export async function saveVisitNotifications(payload: VisitNotificationSource): Promise<void> {
  const recipients = [
    ...new Set(
      [...(payload.assigneeIds || []), ...(payload.previousAssigneeIds || []), payload.dealerId]
        .map((id) => String(id || '').trim())
        .filter(Boolean)
    )
  ];
  if (!recipients.length) return;

  const rows = recipients.map((userId) => ({
    id: `${userId}:${payload.visitId}:${payload.action}:${payload.notifiedAt}`,
    userId,
    type: 'visit' as UserNotificationType,
    title: payload.title,
    body: payload.bookingMessage || payload.title,
    visitId: payload.visitId,
    payload: payload as unknown as Record<string, unknown>,
    read: false
  }));

  await UserNotification.bulkCreate(rows, { ignoreDuplicates: true });
}

export function formatUserNotification(row: UserNotification) {
  const payload = (row.payload || {}) as Record<string, unknown>;
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    read: row.read,
    visitId: row.visitId || payload.visitId || null,
    customerName: payload.customerName || null,
    customerMobile: payload.customerMobile || null,
    visitDate: payload.visitDate || null,
    visitTime: payload.visitTime || null,
    location: payload.location || null,
    bookingMessage: payload.bookingMessage || row.body,
    action: payload.action || null,
    createdAt: row.createdAt,
    notifiedAt: payload.notifiedAt || row.createdAt
  };
}
