import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Constant-time string compare.
 * Unequal lengths return false after a dummy compare so callers do not leak length via early exit alone.
 */
export const timingSafeEqualString = (left: string, right: string): boolean => {
  const a = Buffer.from(String(left), 'utf8');
  const b = Buffer.from(String(right), 'utf8');
  if (a.length !== b.length) {
    if (a.length > 0) {
      timingSafeEqual(a, a);
    }
    return false;
  }
  if (a.length === 0) {
    return false;
  }
  return timingSafeEqual(a, b);
};

export const verifyMetaWebhookToken = (
  provided: unknown,
  expected: string | null | undefined
): boolean => {
  if (!expected) return false;
  if (typeof provided !== 'string') return false;
  return timingSafeEqualString(provided, expected);
};

export type MetaSignatureInspection = {
  valid: boolean;
  reason: string | null;
  receivedHexLength: number;
  localHexLength: number;
};

/**
 * Validate X-Hub-Signature-256 against the exact raw request bytes.
 * Header format: sha256=<hex>
 */
export const inspectMetaHubSignature = (
  rawBody: Buffer,
  signatureHeader: unknown,
  appSecret: string | null | undefined
): MetaSignatureInspection => {
  const empty = { valid: false, receivedHexLength: 0, localHexLength: 0 };
  if (!appSecret) return { ...empty, reason: 'app_secret_missing' };
  if (!Buffer.isBuffer(rawBody)) return { ...empty, reason: 'raw_body_missing' };
  if (typeof signatureHeader !== 'string' || !signatureHeader.trim()) {
    return { ...empty, reason: 'signature_missing' };
  }

  const header = signatureHeader.trim();
  const prefix = 'sha256=';
  if (!header.toLowerCase().startsWith(prefix)) {
    return { ...empty, reason: 'malformed_signature' };
  }

  const receivedHex = header.slice(prefix.length).trim();
  const localHex = createHmac('sha256', appSecret).update(rawBody).digest('hex');
  if (!/^[0-9a-fA-F]{64}$/.test(receivedHex)) {
    return {
      valid: false,
      reason: 'malformed_signature',
      receivedHexLength: receivedHex.length,
      localHexLength: localHex.length
    };
  }

  const expected = Buffer.from(localHex, 'hex');
  const received = Buffer.from(receivedHex, 'hex');
  if (received.length !== expected.length) {
    return {
      valid: false,
      reason: 'signature_length_mismatch',
      receivedHexLength: receivedHex.length,
      localHexLength: localHex.length
    };
  }

  const valid = timingSafeEqual(received, expected);
  return {
    valid,
    reason: valid ? null : 'signature_mismatch',
    receivedHexLength: receivedHex.length,
    localHexLength: localHex.length
  };
};

export const verifyMetaHubSignature = (
  rawBody: Buffer,
  signatureHeader: unknown,
  appSecret: string | null | undefined
): boolean => inspectMetaHubSignature(rawBody, signatureHeader, appSecret).valid;

export const signMetaWebhookBody = (rawBody: Buffer | string, appSecret: string): string => {
  const buf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  return `sha256=${createHmac('sha256', appSecret).update(buf).digest('hex')}`;
};
