import { logError, logInfo } from './loggerHelper';
import { MetaLeadSyncBusyError, syncMetaLeadAds, withMetaLeadSyncLock } from './metaLeadAds/syncLeads';
import { syncEnabledMetaFormsIntoCalling } from './metaLeadAds/callingImport';

const DEFAULT_INTERVAL_MS = 10 * 60 * 1000;

/**
 * Recovery sync for Meta Lead Ads. Webhook import stays primary.
 * Disable with META_LEAD_AUTO_SYNC=false.
 */
export const startMetaLeadAutoSyncCron = (): void => {
  const disabled =
    String(process.env.META_LEAD_AUTO_SYNC || '')
      .trim()
      .toLowerCase() === 'false';
  if (disabled) {
    logInfo('Meta lead auto-sync cron disabled (META_LEAD_AUTO_SYNC=false)');
    return;
  }

  const intervalMs = Math.max(
    60_000,
    Number(process.env.META_LEAD_AUTO_SYNC_INTERVAL_MS || DEFAULT_INTERVAL_MS) || DEFAULT_INTERVAL_MS
  );

  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await withMetaLeadSyncLock(() => syncMetaLeadAds());
      await syncEnabledMetaFormsIntoCalling();
      logInfo('Meta lead auto-sync completed', {
        fetched: result.fetched,
        inserted: result.inserted,
        updated: result.updated,
        failed: result.failed
      });
    } catch (error) {
      if (error instanceof MetaLeadSyncBusyError) {
        logInfo('Meta lead auto-sync skipped — sync already running');
      } else {
        logError('Meta lead auto-sync failed', error);
      }
    } finally {
      running = false;
    }
  };

  logInfo('Meta lead auto-sync cron started', {
    intervalMs,
    intervalMinutes: Math.round(intervalMs / 60_000)
  });

  setInterval(() => {
    void tick();
  }, intervalMs);
};
