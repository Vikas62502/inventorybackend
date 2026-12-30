import { Op, WhereOptions } from 'sequelize';

export const INSTALLATION_HOLD_MS = 24 * 60 * 60 * 1000;

export const isInstallationHoldActive = (quotation: {
  installationHoldAt?: Date | string | null;
  installation_hold_at?: Date | string | null;
  installationReadyForInstaller?: boolean | null;
  installationReleasedAt?: Date | string | null;
}): boolean => {
  if (quotation.installationReadyForInstaller || quotation.installationReleasedAt) return false;
  const raw = quotation.installationHoldAt ?? quotation.installation_hold_at;
  if (!raw) return false;
  const holdAt = new Date(raw).getTime();
  return Number.isFinite(holdAt) && Date.now() - holdAt < INSTALLATION_HOLD_MS;
};

/**
 * Rows visible in installer / admin installation queues after Payment Management release.
 * A file retrieved from Installation stays on its current step for one day (hold).
 */
export const buildReleasedToInstallerWhere = (): WhereOptions => ({
  [Op.or]: [
    { installationReadyForInstaller: true },
    { installationReleasedAt: { [Op.ne]: null } },
    { installationHoldAt: { [Op.gt]: new Date(Date.now() - INSTALLATION_HOLD_MS) } }
  ]
});

export const INSTALLER_RELEASE_STATUSES = [
  'pending_installer',
  'installer_in_progress',
  'installer_partial_approved',
  'installer_approved',
  'pending_baldev',
  'baldev_approved',
  'completed'
] as const;

/**
 * Approved Installation queue — installer_approved only.
 * Metering lives on meteringStatus; pending_metering must not appear here.
 */
export const INSTALLER_APPROVED_QUEUE_STATUSES = ['installer_approved'] as const;

export const METERING_QUEUE_STATUSES = [
  'pending_metering',
  'metering_in_progress',
  'metering_approved',
  'meter_installation_pending',
  'mco'
] as const;

/** True when the client wants only Payment Management → installer released rows. */
export const isReleasedToInstallerListQuery = (query: Record<string, unknown>): boolean => {
  const operationalView = String(query.operationalView || '').toLowerCase();
  if (operationalView === 'installer') return true;
  if (String(query.scope || '').toLowerCase() === 'installer_queue') return true;
  for (const key of [
    'releasedToInstaller',
    'released_to_installer',
    'installationReleased',
    'installation_released',
    'installationReadyForInstaller',
    'installation_ready_for_installer',
    'sentToInstaller',
    'sent_to_installer'
  ]) {
    const raw = query[key];
    if (raw === true || raw === 1) return true;
    const v = String(raw ?? '').trim().toLowerCase();
    if (v === 'true' || v === '1' || v === 'yes') return true;
  }
  return false;
};

export const resolveInstallerQueueStatuses = (statusQuery: string | undefined): string => {
  const raw = String(statusQuery || '').trim().toLowerCase();
  if (!raw) return INSTALLER_RELEASE_STATUSES.join(',');
  if (raw === 'pending_installer') return 'pending_installer';
  // Approved Installation = installer_approved only (not metering / payment completed).
  if (raw === 'approved') return INSTALLER_APPROVED_QUEUE_STATUSES.join(',');
  return raw;
};
