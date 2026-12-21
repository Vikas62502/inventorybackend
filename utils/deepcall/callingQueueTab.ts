/** Dealer Calling Data DeepCall tab — open DeepCall customers, follow-ups stay on the follow-up list. */

const sourceOf = (row: Record<string, any> | null | undefined): string =>
  String(row?.leadSource || row?.lead_source || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');

export const isDeepcallQueueLead = (row: Record<string, any> | null | undefined): boolean =>
  sourceOf(row) === 'deepcall' || sourceOf(row) === 'deep_call';

export const isDeepcallFollowUpLead = (row: Record<string, any> | null | undefined): boolean => {
  if (!row) return false;
  if (row.nextFollowUpAt || row.next_follow_up_at) return true;
  const status = String(row.status || '')
    .trim()
    .toLowerCase();
  const action = String(row.action || '')
    .trim()
    .toLowerCase();
  return status === 'rescheduled' || action === 'follow_up' || action === 'rescheduled';
};

/** New DeepCall customers for the Calling Data DeepCall tab. Follow-ups stay out. */
export const dealerDeepcallTabLeads = (queue: Array<Record<string, any>> | null | undefined) =>
  (Array.isArray(queue) ? queue : []).filter(
    (row) => isDeepcallQueueLead(row) && !isDeepcallFollowUpLead(row)
  );

export const dealerDeepcallTabFields = (queue: Array<Record<string, any>> | null | undefined) => {
  const deepcallLeads = dealerDeepcallTabLeads(queue);
  return {
    deepcallLeads,
    deepcall_leads: deepcallLeads,
    deepcallCount: deepcallLeads.length,
    deepcall_count: deepcallLeads.length
  };
};
