import { logError, logInfo } from './loggerHelper';

export type WhatsAppTemplateSend = {
  to: string;
  template: string;
  language: string;
  category: 'utility' | 'authentication' | 'transactional' | 'marketing';
  parameters: string[];
  buttonParameters?: string[];
  idempotencyKey: string;
};

function commHeaders(): Record<string, string> | null {
  const apiKey = String(process.env.WHATSAPP_COMM_API_KEY || '').trim();
  const bearer = String(process.env.WHATSAPP_COMM_BEARER_TOKEN || '').trim();
  if (!apiKey && !bearer) return null;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers['X-API-Key'] = apiKey;
  else headers.Authorization = `Bearer ${bearer}`;
  return headers;
}

export function whatsappCommConfigured(): boolean {
  return Boolean(commHeaders());
}

export async function sendWhatsAppTemplate(payload: WhatsAppTemplateSend): Promise<{ ok: boolean; status: number }> {
  const headers = commHeaders();
  if (!headers) {
    return { ok: false, status: 0 };
  }
  const url = String(process.env.WHATSAPP_COMM_SEND_URL || 'https://comm.chairbordsolar.com/api/v1/whatsapp/send').trim();
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });
    const ok = response.status === 200 || response.status === 202;
    if (!ok) {
      logError('WhatsApp template send failed', new Error(`HTTP ${response.status}`), {
        template: payload.template,
        status: response.status
      });
    } else {
      logInfo('WhatsApp template send accepted', {
        template: payload.template,
        status: response.status
      });
    }
    return { ok, status: response.status };
  } catch (error) {
    logError('WhatsApp template send failed', error, { template: payload.template });
    return { ok: false, status: 0 };
  }
}
