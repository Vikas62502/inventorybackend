/**
 * Customer Journey (§DK / FE §106) — quotation workflow fields the SPA merges
 * with calling-actions. Do not invent completed stages; echo real statuses + ISO times.
 */

const toIso = (value: unknown): string | null => {
  if (value == null || value === '') return null;
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  const d = new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
};

const FINAL_STATUSES = new Set([
  'pending_baldev',
  'baldev_approved',
  'baldev_rejected',
  'completed'
]);

/**
 * Final Confirmation aliases for Journey chips.
 * Prefer completionAt; also echo baldevApprovedAt so FE date parsers find a match.
 */
export function customerJourneyWorkflowApiFields(q: {
  status?: string | null;
  installationStatus?: string | null;
  installation_status?: string | null;
  meteringStatus?: string | null;
  metering_status?: string | null;
  completionAt?: Date | string | null;
  completion_at?: Date | string | null;
  baldevApprovedAt?: Date | string | null;
  baldev_approved_at?: Date | string | null;
  statusApprovedAt?: Date | string | null;
  status_approved_at?: Date | string | null;
  approvedAt?: Date | string | null;
  approved_at?: Date | string | null;
}): Record<string, unknown> {
  const installationStatus = String(
    q.installationStatus ?? q.installation_status ?? ''
  )
    .trim()
    .toLowerCase();
  const meteringStatus = String(q.meteringStatus ?? q.metering_status ?? '')
    .trim()
    .toLowerCase();
  const completionAt = toIso(q.completionAt ?? q.completion_at);
  const baldevApprovedAt =
    toIso(q.baldevApprovedAt ?? q.baldev_approved_at) ||
    (installationStatus === 'baldev_approved' ||
    installationStatus === 'completed' ||
    meteringStatus === 'baldev_approved' ||
    meteringStatus === 'completed'
      ? completionAt
      : null);
  const finalConfirmationStatus = FINAL_STATUSES.has(installationStatus)
    ? installationStatus
    : FINAL_STATUSES.has(meteringStatus)
      ? meteringStatus
      : null;
  const statusApprovedAt = toIso(
    q.statusApprovedAt ?? q.status_approved_at ?? q.approvedAt ?? q.approved_at
  );

  return {
    status: q.status ?? null,
    statusApprovedAt,
    status_approved_at: statusApprovedAt,
    completionAt,
    completion_at: completionAt,
    baldevApprovedAt,
    baldev_approved_at: baldevApprovedAt,
    finalConfirmationStatus,
    final_confirmation_status: finalConfirmationStatus
  };
}
