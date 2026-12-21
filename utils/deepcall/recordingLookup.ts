import DeepcallCallReport from '../../models/DeepcallCallReport';
import { callDeepcall, isDeepcallConfigured } from './v2Client';
import {
  deepcallRecordingsFromPayload,
  type DeepcallRecording
} from './callDetails';

const DETAIL_PATHS = ['/api/v2/CallReport/detail', '/api/v2/callreport/detail'];

/** Call Detail needs clId. rType rcrd returns the recording stream URLs. */
const DETAIL_BODIES = (callId: string): Array<Record<string, unknown>> => [
  { clId: callId, rType: 'rcrd' },
  { clId: callId },
  { clId: callId, rType: 'allDetail' },
  { callId, rType: 'rcrd' }
];

const isDeepcallHttps = (value: string): boolean => {
  if (!/^https:\/\//i.test(value)) return false;
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === 'deepcall.com' || host.endsWith('.deepcall.com');
  } catch {
    return false;
  }
};

const pushUrl = (value: unknown, out: DeepcallRecording[], seen: Set<string>, nodeId: string | null) => {
  const url = String(value ?? '').trim();
  if (!isDeepcallHttps(url) || seen.has(url)) return;
  seen.add(url);
  out.push({ url, nodeId });
};

const collectUrls = (value: unknown, out: DeepcallRecording[], seen: Set<string>, depth: number) => {
  if (depth > 6 || value == null) return;
  if (typeof value === 'string') {
    const path = value.toLowerCase();
    if (!path.includes('recording') && !path.includes('directstream') && !/\.(mp3|wav|ogg)(\?|$)/.test(path)) return;
    pushUrl(value, out, seen, null);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collectUrls(item, out, seen, depth + 1);
    return;
  }
  if (typeof value === 'object') {
    const row = value as Record<string, unknown>;
    const nodeId = String(row.nodeId || row.nodeid || '').trim() || null;
    for (const key of ['file', 'url', 'recording', 'recordingUrl', 'recording_url', 'link']) {
      if (typeof row[key] === 'string') pushUrl(row[key], out, seen, nodeId);
    }
    for (const nested of Object.values(row)) {
      if (nested && typeof nested === 'object') collectUrls(nested, out, seen, depth + 1);
    }
  }
};

export const recordingsFromDeepcallPayload = (payload: unknown): DeepcallRecording[] => {
  const direct = deepcallRecordingsFromPayload(payload);
  if (direct.length) return direct;
  const out: DeepcallRecording[] = [];
  collectUrls(payload, out, new Set<string>(), 0);
  return out;
};

const rememberRecordings = async (callId: string, recordings: DeepcallRecording[]) => {
  if (!callId || !recordings.length) return;
  const row = await DeepcallCallReport.findOne({ where: { callId } });
  if (!row) return;
  const payload = row.payload && typeof row.payload === 'object' ? { ...(row.payload as Record<string, unknown>) } : {};
  const existing = deepcallRecordingsFromPayload(payload);
  if (existing.length) return;
  payload.recordings = recordings.map((item) => ({ file: item.url, nodeid: item.nodeId }));
  row.payload = payload;
  await row.save();
};

/** Ask DeepCall for the call recording when the push report arrived without a playable link. */
export const lookupDeepcallRecordings = async (callId: string): Promise<DeepcallRecording[]> => {
  const id = String(callId || '').trim();
  if (!id || !isDeepcallConfigured()) return [];
  for (const path of DETAIL_PATHS) {
    for (const body of DETAIL_BODIES(id)) {
      try {
        const result = await callDeepcall(path, body, { timeoutMs: 8000 });
        if (result.kind !== 'json') continue;
        const recordings = recordingsFromDeepcallPayload(result.json.data ?? result.json);
        if (recordings.length) {
          await rememberRecordings(id, recordings).catch(() => undefined);
          return recordings;
        }
      } catch {
        // Try the next documented id field. Missing login or an unknown call stays without audio.
      }
    }
  }
  return [];
};

export const fillMissingDeepcallRecordings = async <T extends { callId?: string; recordings?: DeepcallRecording[]; talkDuration?: number | null; callDuration?: number | null }>(
  rows: T[]
): Promise<T[]> => {
  const missing = rows.filter((row) => {
    const duration = Number(row.callDuration ?? row.talkDuration ?? 0);
    return Boolean(row.callId) && duration > 0 && !(row.recordings && row.recordings.length);
  });
  if (!missing.length || !isDeepcallConfigured()) return rows;

  const queue = missing.slice(0, 50);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
    while (cursor < queue.length) {
      const row = queue[cursor];
      cursor += 1;
      const recordings = await lookupDeepcallRecordings(String(row.callId || ''));
      if (recordings.length) {
        row.recordings = recordings;
        const url = recordings[0]?.url ?? null;
        const target = row as T & { recordingUrl?: string | null; recording_url?: string | null };
        target.recordingUrl = url;
        target.recording_url = url;
      }
    }
  });
  await Promise.all(workers);
  return rows;
};
