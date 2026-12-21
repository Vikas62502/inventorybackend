import { randomUUID } from 'crypto';
import DeepcallCallReport from '../../models/DeepcallCallReport';
import { logWarn } from '../loggerHelper';
import { importDeepcallReportIntoCalling } from './callingImport';
import { resolveDeepcallReportAgent } from './reportAgent';
import { deepcallRecordingsFromPayload } from './callDetails';

const asString = (v: unknown): string | null => {
  if (typeof v === 'string') {
    const t = v.trim();
    return t.length ? t : null;
  }
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  return null;
};

const asInt = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isFinite(v)) return Math.trunc(v);
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? Math.trunc(n) : null;
  }
  return null;
};

export type PersistDeepcallReportResult =
  | { ok: true; callId: string; created: boolean }
  | { ok: false; reason: 'missing_call_id' | 'invalid_body' };

/**
 * Upsert one Deepcall push-report by callId. Full JSON kept in payload.
 */
export async function persistDeepcallCallReport(
  body: unknown
): Promise<PersistDeepcallReportResult> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, reason: 'invalid_body' };
  }
  const row = body as Record<string, unknown>;
  const callId = asString(row.callId ?? row.call_id);
  if (!callId) return { ok: false, reason: 'missing_call_id' };

  const fields = {
    callStatus: asInt(row.callStatus ?? row.call_status),
    cType: asString(row.cType ?? row.c_type),
    did: asString(row.DID ?? row.did),
    campId: asInt(row.campId ?? row.camp_id),
    userId: asString(row.userId ?? row.user_id),
    cNumber: asString(row.cNumber ?? row.c_number),
    masterAgent: await resolveDeepcallReportAgent({
      masterAgent: asInt(row.masterAgent ?? row.master_agent),
      payload: row
    }),
    firstAttended: asString(row.firstAttended ?? row.first_attended),
    talkDuration: asInt(row.talkDuration ?? row.talk_duration),
    lastFirstDuration: asInt(row.lastFirstDuration ?? row.last_first_duration),
    ivrSTime: asString(row.ivrSTime ?? row.ivr_s_time),
    ivrETime: asString(row.ivrETime ?? row.ivr_e_time),
    exitCode: asInt(row.exitCode ?? row.exit_code),
    payload: row as object,
    updatedAt: new Date()
  };

  const existing = await DeepcallCallReport.findOne({ where: { callId } });
  if (existing) {
    const previous = existing.payload && typeof existing.payload === 'object' ? (existing.payload as Record<string, unknown>) : {};
    const incoming = fields.payload && typeof fields.payload === 'object' ? (fields.payload as Record<string, unknown>) : {};
    if (!deepcallRecordingsFromPayload(incoming).length && deepcallRecordingsFromPayload(previous).length) {
      fields.payload = {
        ...incoming,
        recordings: previous.recordings,
        aHDetail: Array.isArray(incoming.aHDetail) && incoming.aHDetail.length ? incoming.aHDetail : previous.aHDetail,
        nHDetail: Array.isArray(incoming.nHDetail) && incoming.nHDetail.length ? incoming.nHDetail : previous.nHDetail
      };
    }
    await existing.update(fields);
  } else {
    await DeepcallCallReport.create({
      id: randomUUID(),
      callId,
      ...fields,
      receivedAt: new Date()
    });
  }

  try {
    await importDeepcallReportIntoCalling({
      callId,
      cNumber: fields.cNumber,
      masterAgent: fields.masterAgent,
      payload: fields.payload
    });
  } catch (error) {
    logWarn('DeepCall call was stored but not added to calling data', {
      callId,
      message: error instanceof Error ? error.message : String(error)
    });
  }

  return { ok: true, callId, created: !existing };
}
