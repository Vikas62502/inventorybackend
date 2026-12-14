import { Op } from 'sequelize';
import { QuotationInstallationDoc } from '../models/index-quotation';
import { resolveBrowsableMediaUrlMap } from './s3Service';

/**
 * Account Management PI files (docType `installer_pi`) as real http(s) URLs.
 * Stored as object keys; echoed as presigned/public URLs, never bare keys.
 */

export const piUploadApiFields = (urls: string[]) => {
  const piUploadUrls = urls.filter((u) => /^https?:\/\//i.test(u));
  const piUploadUrl = piUploadUrls[0] ?? null;
  return {
    piUploadUrl,
    pi_upload_url: piUploadUrl,
    piUploadUrls,
    pi_upload_urls: piUploadUrls
  };
};

/** §DO — Send to uploaded / Move back (no file). Default false. */
export const parsePiMarkedUploaded = (raw: unknown): boolean | undefined => {
  if (raw === undefined) return undefined;
  if (raw === null || raw === '') return false;
  if (typeof raw === 'boolean') return raw;
  const s = String(raw).trim().toLowerCase();
  if (s === 'true' || s === '1' || s === 'yes' || s === 'on') return true;
  if (s === 'false' || s === '0' || s === 'no' || s === 'off') return false;
  return Boolean(raw);
};

export const piMarkedUploadedApiFields = (row: Record<string, unknown> | null | undefined) => {
  const marked = Boolean(row?.piMarkedUploaded ?? row?.pi_marked_uploaded);
  return {
    piMarkedUploaded: marked,
    pi_marked_uploaded: marked
  };
};

/** One query + one presign pass for a page of quotations. Never throws. */
export const loadPiUploadFieldsMap = async (
  quotationIds: Array<string | number>
): Promise<Map<string, ReturnType<typeof piUploadApiFields>>> => {
  const out = new Map<string, ReturnType<typeof piUploadApiFields>>();
  const ids = Array.from(new Set(quotationIds.map((id) => String(id)).filter(Boolean)));
  if (!ids.length) return out;
  try {
    const rows = await QuotationInstallationDoc.findAll({
      where: { quotationId: { [Op.in]: ids }, docType: 'installer_pi' },
      attributes: ['quotationId', 'fileUrl'],
      order: [
        ['uploadedAt', 'ASC'],
        ['createdAt', 'ASC']
      ]
    });
    const keysById = new Map<string, string[]>();
    for (const row of rows) {
      const qid = String(row.quotationId);
      if (!keysById.has(qid)) keysById.set(qid, []);
      keysById.get(qid)!.push(String(row.fileUrl));
    }
    const urlMap = await resolveBrowsableMediaUrlMap([...keysById.values()].flat());
    for (const id of ids) {
      const urls = [
        ...new Set(
          (keysById.get(id) || [])
            .map((k) => urlMap.get(k.trim()) || null)
            .filter((u): u is string => !!u)
        )
      ];
      out.set(id, piUploadApiFields(urls));
    }
  } catch {
    // PI echo is best-effort on lists
  }
  return out;
};
