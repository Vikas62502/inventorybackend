/**
 * Meta Lead Ads webhook configuration.
 * Secrets stay server-side — never log or return them.
 */

const trimOrNull = (value: unknown): string | null => {
  let s = String(value ?? '').trim();
  if (
    (s.startsWith("'") && s.endsWith("'") && s.length >= 2) ||
    (s.startsWith('"') && s.endsWith('"') && s.length >= 2)
  ) {
    s = s.slice(1, -1).trim();
  }
  return s ? s : null;
};

export type MetaWebhookConfig = {
  verifyToken: string | null;
  appSecret: string | null;
};

export const getMetaWebhookConfig = (): MetaWebhookConfig => ({
  verifyToken: trimOrNull(process.env.META_WEBHOOK_VERIFY_TOKEN),
  appSecret: trimOrNull(process.env.META_APP_SECRET)
});
