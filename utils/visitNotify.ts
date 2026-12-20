import { emitRealtime, realtimeEvents } from './realtime';
import { saveVisitNotifications } from './userNotifications';

export type VisitNotifyAction = 'assigned' | 'transferred' | 'rescheduled' | 'updated' | 'deleted';

export interface VisitNotifyPayload {
  action: VisitNotifyAction;
  visitId: string;
  dealerId: string;
  quotationId: string | null;
  assigneeIds: string[];
  previousAssigneeIds?: string[];
  customerName: string;
  customerMobile: string;
  visitDate: string;
  visitTime: string;
  location: string;
  locationLink: string | null;
  notes: string | null;
  status: string;
  bookingMessage: string;
  title: string;
  notifiedAt: string;
}

const splitName = (full: string) => {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  return {
    firstName: parts[0] || '',
    lastName: parts.slice(1).join(' ')
  };
};

export const customerFromVisitRecord = (visit: {
  customerName?: string | null;
  customerMobile?: string | null;
  quotation?: { customer?: { firstName?: string; lastName?: string; mobile?: string } | null } | null;
}) => {
  const quoteCustomer = visit.quotation?.customer;
  const storedName = String(visit.customerName || '').trim();
  const storedMobile = String(visit.customerMobile || '').trim();
  const quoteName = `${String(quoteCustomer?.firstName || '').trim()} ${String(quoteCustomer?.lastName || '').trim()}`.trim();
  const name = quoteName || storedName;
  const mobile = String(quoteCustomer?.mobile || '').trim() || storedMobile;
  const split = splitName(name);
  return {
    firstName: String(quoteCustomer?.firstName || '').trim() || split.firstName,
    lastName: String(quoteCustomer?.lastName || '').trim() || split.lastName,
    fullName: name,
    mobile
  };
};

export const buildVisitBookingMessage = (input: {
  customerName: string;
  customerMobile: string;
  location: string;
  locationLink?: string | null;
  systemSize?: string | null;
  visitDate: string;
  visitTime: string;
}): string => {
  const name = input.customerName.trim() || '—';
  const contact = input.customerMobile.trim() || '—';
  const address = input.location.trim() || '—';
  const locationLink = String(input.locationLink || '').trim();
  const systemSize = String(input.systemSize || '').trim() || '—';
  return [
    '*Free Site Survey Booking*',
    `Customer Name - ${name}`,
    `Contact Number - ${contact}`,
    `Address - ${address}`,
    '',
    `Location - ${locationLink}`,
    '',
    `Required System Size - ${systemSize}`,
    '',
    `Date - ${input.visitDate}`,
    `Time Frame - ${input.visitTime}`
  ].join('\n');
};

const titleForAction = (action: VisitNotifyAction, customerName: string) => {
  const who = customerName.trim() || 'customer';
  if (action === 'assigned') return `New visit assigned · ${who}`;
  if (action === 'transferred') return `Visit transferred · ${who}`;
  if (action === 'rescheduled') return `Visit rescheduled · ${who}`;
  if (action === 'deleted') return `Visit cancelled · ${who}`;
  return `Visit updated · ${who}`;
};

export const emitVisitUpdated = (payload: Omit<VisitNotifyPayload, 'title' | 'notifiedAt' | 'bookingMessage'> & {
  bookingMessage?: string;
  systemSize?: string | null;
}): void => {
  const customerName = payload.customerName || '';
  const bookingMessage =
    payload.bookingMessage ||
    buildVisitBookingMessage({
      customerName,
      customerMobile: payload.customerMobile,
      location: payload.location,
      locationLink: payload.locationLink,
      systemSize: payload.systemSize,
      visitDate: payload.visitDate,
      visitTime: payload.visitTime
    });

  const full: VisitNotifyPayload = {
    ...payload,
    quotationId: payload.quotationId || null,
    bookingMessage,
    title: titleForAction(payload.action, customerName),
    notifiedAt: new Date().toISOString()
  };

  const userRooms = new Set<string>();
  for (const id of [...payload.assigneeIds, ...(payload.previousAssigneeIds || []), payload.dealerId]) {
    const trimmed = String(id || '').trim();
    if (trimmed) userRooms.add(`user:${trimmed}`);
  }

  if (userRooms.size) {
    emitRealtime(realtimeEvents.visitUpdated, full, [...userRooms]);
  }
  void saveVisitNotifications(full).catch(() => undefined);

  // List refresh for other open sessions. Booking text stays on the user rooms.
  const refreshPayload = {
    action: full.action,
    visitId: full.visitId,
    dealerId: full.dealerId,
    quotationId: full.quotationId,
    assigneeIds: full.assigneeIds,
    status: full.status,
    notifiedAt: full.notifiedAt
  };
  emitRealtime(realtimeEvents.visitUpdated, refreshPayload, ['stream:admin', 'stream:dealers', 'stream:backend']);
};
