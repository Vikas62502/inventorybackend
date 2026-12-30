import { Op } from 'sequelize';
import { Quotation } from '../models/index-quotation';
import { INSTALLATION_HOLD_MS } from '../constants/workflowQueues';
import { logError, logInfo } from './loggerHelper';

const CHECK_MS = 10 * 60 * 1000;
let started = false;

const METERING_STARTED = new Set([
  'metering_in_progress',
  'metering_approved',
  'meter_installation_pending',
  'meter_install_pending',
  'mco'
]);

/**
 * A retrieved file keeps its installation step for one day.
 * After that, installation returns to pending. Metering stays on the step it had reached.
 */
export async function expireInstallationHolds(): Promise<number> {
  const cutoff = new Date(Date.now() - INSTALLATION_HOLD_MS);
  let rows: Quotation[] = [];
  try {
    rows = await Quotation.findAll({
      where: {
        installationHoldAt: { [Op.lte]: cutoff },
        installationReadyForInstaller: false,
        installationReleasedAt: null
      }
    });
  } catch (error) {
    logError('Installation hold expiry skipped', error);
    return 0;
  }
  let changed = 0;
  for (const row of rows) {
    const metering = String((row as any).meteringStatus || '').trim();
    const patch: Record<string, unknown> = { installationHoldAt: null };
    if (!METERING_STARTED.has(metering)) {
      patch.installationStatus = 'pending_installer';
      patch.installerInProgressAt = null;
      patch.installerApprovedAt = null;
      patch.installationPartialApproved = false;
      patch.installationPartialApprovedAt = null;
    }
    await row.update(patch as any);
    changed += 1;
  }
  return changed;
}

export function startInstallationHoldCron(): void {
  if (started) return;
  started = true;
  const tick = () => {
    void expireInstallationHolds().catch((error) => logError('Installation hold expiry failed', error));
  };
  setInterval(tick, CHECK_MS).unref();
  tick();
  logInfo('Installation hold expiry started', { holdHours: 24 });
}
