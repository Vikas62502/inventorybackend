import AWS from 'aws-sdk';
import fs from 'fs';
import path from 'path';
import mime from 'mime-types';
import { logInfo, logError } from '../utils/loggerHelper';

const normalizeAwsEnvValue = (value: string | undefined, fallback = ''): string => {
  const normalized = String(value || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '');

  if (!normalized) return fallback;

  const lower = normalized.toLowerCase();
  if (lower === 'undefined' || lower === 'null') {
    return fallback;
  }

  return normalized;
};

const BUCKET_NAME = normalizeAwsEnvValue(process.env.AWS_BUCKET_NAME, 'cbpl-bajaj-node');
const AWS_REGION = normalizeAwsEnvValue(process.env.AWS_REGION, 'ap-south-1');

let cachedS3: AWS.S3 | null = null;

type AwsStorageConfig = {
  bucketName: string;
  region: string;
  accessKeyId?: string;
  secretAccessKey?: string;
};

const createStorageConfigError = (message: string): Error => {
  const err = new Error(message) as Error & { code?: string };
  err.code = 'S3_CONFIG_MISSING';
  return err;
};

export const resolveAwsStorageConfig = (): AwsStorageConfig => {
  const region = normalizeAwsEnvValue(process.env.AWS_REGION, 'ap-south-1');
  const bucketName = normalizeAwsEnvValue(process.env.AWS_BUCKET_NAME, 'cbpl-bajaj-node');
  const accessKeyId = normalizeAwsEnvValue(process.env.AWS_ACCESS_KEY);
  const secretAccessKey = normalizeAwsEnvValue(process.env.AWS_SECRET_KEY);

  if (!region) {
    throw createStorageConfigError('AWS_REGION is not configured.');
  }
  if (!bucketName) {
    throw createStorageConfigError('AWS bucket is not configured. Set AWS_BUCKET_NAME or AWS_S3_BUCKET.');
  }

  return {
    bucketName,
    region,
    ...(accessKeyId ? { accessKeyId } : {}),
    ...(secretAccessKey ? { secretAccessKey } : {})
  };
};

/** Lazy client so processes that never upload do not need credentials at import time. */
export const getS3Client = (): AWS.S3 => {
  if (!cachedS3) {
    const accessKeyId = normalizeAwsEnvValue(process.env.AWS_ACCESS_KEY || process.env.AWS_ACCESS_KEY_ID);
    const secretAccessKey = normalizeAwsEnvValue(process.env.AWS_SECRET_KEY || process.env.AWS_SECRET_ACCESS_KEY);
    const region = normalizeAwsEnvValue(process.env.AWS_REGION, 'ap-south-1');
    if (accessKeyId && secretAccessKey) {
      AWS.config.update({ accessKeyId, secretAccessKey, region });
    } else {
      AWS.config.update({ region });
    }
    cachedS3 = new AWS.S3({ region });
  }
  return cachedS3;
};

/** Undo accidental multiple URI-encoding (e.g. %2520 → space) when recovering keys from URLs. */
const decodeUrlEncodedRepeatedly = (input: string, maxPasses = 4): string => {
  let out = input;
  for (let i = 0; i < maxPasses; i++) {
    try {
      const next = decodeURIComponent(out.replace(/\+/g, ' '));
      if (next === out) break;
      out = next;
    } catch {
      break;
    }
  }
  return out;
};

/**
 * Turn multipart original filenames into safe S3 suffixes so object keys match URLs clients request
 * (avoids literal %20 / double-encoding in keys and broken public links).
 */
export const sanitizeFilenameForS3Key = (originalname: string): string => {
  const rawBase = path.basename(String(originalname || '').trim() || 'upload');
  const base = decodeUrlEncodedRepeatedly(rawBase);
  const ext = path.extname(base).toLowerCase();
  const stem = ext ? base.slice(0, -ext.length) : base;
  const safeStem = stem
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  const safe = `${safeStem || 'file'}${ext}`;
  return safe.slice(0, 200);
};

/** Decode URL path (may be partially encoded) into the canonical S3 object key. */
export const decodeS3UrlPathToKey = (rawPath: string): string | null => {
  const trimmed = rawPath.replace(/^\/+/, '').split('?')[0];
  if (!trimmed) return null;
  const segments = trimmed.split('/').filter(Boolean);
  const decoded = segments.map((seg) => decodeUrlEncodedRepeatedly(seg)).join('/');
  return decoded || null;
};

const toBool = (value: string | undefined, fallback = false): boolean => {
  if (value === undefined) return fallback;
  return value.toLowerCase() === 'true';
};

// Default to signed URLs so private buckets work out-of-the-box.
const shouldUseSignedUrls = toBool(process.env.AWS_S3_USE_SIGNED_URLS, true);
const shouldUsePublicReadAcl = toBool(process.env.AWS_S3_USE_PUBLIC_READ_ACL, false);
const signedUrlTtlSeconds = Number(process.env.AWS_S3_SIGNED_URL_TTL_SECONDS || 604800); // 7 day

export const buildS3ObjectUrl = (key: string): string => {
  const encodedKey = key
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  return `https://${BUCKET_NAME}.s3.${AWS_REGION}.amazonaws.com/${encodedKey}`;
};

/**
 * Upload a buffer to an EXACT S3 key (no timestamp/folder munging). Returns the key.
 * Used where the object path is part of the contract, e.g. quotations/{id}/pi/….
 */
export async function uploadBufferToS3Key(
  fileBuffer: Buffer,
  key: string,
  originalFilename: string
): Promise<string> {
  try {
    const contentType =
      mime.lookup(path.extname(String(originalFilename || '')) || path.extname(key)) ||
      'application/octet-stream';
    const uploadParams: AWS.S3.PutObjectRequest = {
      Bucket: BUCKET_NAME,
      Key: key,
      Body: fileBuffer,
      ContentType: contentType,
      // Open inline (new tab) for PDFs and images instead of forcing a download.
      ContentDisposition: 'inline'
    };
    if (shouldUsePublicReadAcl) {
      uploadParams.ACL = 'public-read';
    }
    const uploadResult = await getS3Client().upload(uploadParams).promise();
    logInfo('✅ S3 Upload Successful (exact key)', { s3Key: uploadResult.Key, contentType });
    return uploadResult.Key;
  } catch (error) {
    logError('❌ S3 Upload Failed (exact key)', error, { key });
    throw error;
  }
}

/**
 * Upload a file from disk to S3
 * @param filePath - Path to the file on disk
 * @param folder - Folder name in S3 (default: 'photos')
 * @returns File info with S3 key and URL
 */
export async function uploadFileToS3(filePath: string, folder: string = 'photos'): Promise<{
  fileName: string;
  fileType: string;
  filePath: string;
  key: string;
}> {
  try {
    logInfo('📤 Initiating S3 upload', { filePath, folder });

    if (!fs.existsSync(filePath)) {
      throw new Error(`File not found: ${filePath}`);
    }

    const fileStream = fs.createReadStream(filePath);
    const fileName = sanitizeFilenameForS3Key(path.basename(filePath));
    const fileExtension = path.extname(fileName);
    const contentType = mime.lookup(fileExtension) || 'application/octet-stream';
    const s3Key = `${folder}/${Date.now()}_${fileName}`;

    const uploadParams: AWS.S3.PutObjectRequest = {
      Bucket: BUCKET_NAME,
      Key: s3Key,
      Body: fileStream,
      ContentType: contentType,
    };
    if (shouldUsePublicReadAcl) {
      uploadParams.ACL = 'public-read';
    }

    const uploadResult = await getS3Client().upload(uploadParams).promise();
    const finalFileUrl = shouldUseSignedUrls
      ? await generatePublicUrl(uploadResult.Key, signedUrlTtlSeconds)
      : uploadResult.Location || buildS3ObjectUrl(uploadResult.Key);

    const fileInfo = {
      fileName: uploadResult.Key.split('/').pop() || fileName,
      fileType: contentType,
      filePath: finalFileUrl,
      key: uploadResult.Key,
    };

    logInfo('✅ S3 Upload Successful', {
      s3Key: fileInfo.key,
      fileName: fileInfo.fileName,
      contentType: fileInfo.fileType,
      location: fileInfo.filePath,
    });

    return fileInfo;
  } catch (error) {
    logError('❌ S3 Upload Failed', error, { filePath, folder });
    throw error;
  }
}

/**
 * Upload a file buffer to S3 (from memory, no disk file)
 * @param fileBuffer - File buffer (can be base64 string or Buffer)
 * @param filename - Original filename
 * @param folder - Folder name in S3 (default: 'photos')
 * @returns S3 key
 */
export async function uploadFileToS3FromBuffer(
  fileBuffer: Buffer | string,
  filename: string,
  folder: string = 'photos'
): Promise<string> {
  try {
    logInfo('📤 Initiating S3 upload from buffer', { filename, folder });

    const buffer = Buffer.isBuffer(fileBuffer) ? fileBuffer : Buffer.from(fileBuffer, 'base64');
    const safeFilename = sanitizeFilenameForS3Key(filename);
    const fileExtension = path.extname(safeFilename);
    const contentType = mime.lookup(fileExtension) || 'application/octet-stream';
    const s3Key = `${folder}/${Date.now()}_${safeFilename}`;

    const uploadParams: AWS.S3.PutObjectRequest = {
      Bucket: BUCKET_NAME,
      Key: s3Key,
      Body: buffer,
      ContentType: contentType,
    };
    if (shouldUsePublicReadAcl) {
      uploadParams.ACL = 'public-read';
    }

    const uploadResult = await getS3Client().upload(uploadParams).promise();

    logInfo('✅ S3 Upload Successful (from buffer)', {
      s3Key: uploadResult.Key,
      fileName: filename,
      contentType,
      location: uploadResult.Location,
    });

    return uploadResult.Key;
  } catch (error) {
    logError('❌ S3 Upload Failed (from buffer)', error, { filename, folder });
    throw error;
  }
}

/**
 * Upload a file with public read access
 * @param filePath - Path to the file on disk
 * @param folder - Folder name in S3 (default: 'photos')
 * @returns File info with S3 key and URL
 */
export async function uploadFileWithPublicAccess(
  filePath: string,
  folder: string = 'photos'
): Promise<{
  fileName: string;
  fileType: string;
  filePath: string;
  key: string;
}> {
  try {
    logInfo('📤 Initiating S3 upload with public access', { filePath, folder });

    if (!fs.existsSync(filePath)) {
      throw new Error(`File not found: ${filePath}`);
    }

    const fileStream = fs.createReadStream(filePath);
    const fileName = sanitizeFilenameForS3Key(path.basename(filePath));
    const fileExtension = path.extname(fileName);
    const contentType = mime.lookup(fileExtension) || 'application/octet-stream';
    const s3Key = `${folder}/${Date.now()}_${fileName}`;

    const uploadParams: AWS.S3.PutObjectRequest = {
      Bucket: BUCKET_NAME,
      Key: s3Key,
      Body: fileStream,
      ContentType: contentType,
      ACL: 'public-read',
    };

    const uploadResult = await getS3Client().upload(uploadParams).promise();

    const fileInfo = {
      fileName: uploadResult.Key.split('/').pop() || fileName,
      fileType: contentType,
      filePath: uploadResult.Location,
      key: uploadResult.Key,
    };

    logInfo('✅ S3 Upload Successful (public)', {
      s3Key: fileInfo.key,
      fileName: fileInfo.fileName,
      contentType: fileInfo.fileType,
      location: fileInfo.filePath,
    });

    return fileInfo;
  } catch (error) {
    logError('❌ S3 Upload Failed (public)', error, { filePath, folder });
    throw error;
  }
}

/**
 * Generate a signed URL for a file in S3 (temporary access)
 * @param key - S3 key of the file
 * @param expiresIn - Expiration time in seconds (default: 3600 = 1 hour)
 * @returns Signed URL
 */
const presignUrlCache = new Map<string, { url: string; expiresAt: number }>();

export const isPresignedS3GetUrl = (url: string): boolean =>
  /[?&]X-Amz-Signature=/i.test(url) || /[?&]X-Amz-Algorithm=/i.test(url);

const getCachedPresignedUrl = (key: string): string | null => {
  const hit = presignUrlCache.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now() + 60_000) {
    presignUrlCache.delete(key);
    return null;
  }
  return hit.url;
};

const setCachedPresignedUrl = (key: string, url: string, expiresIn: number): void => {
  presignUrlCache.set(key, {
    url,
    expiresAt: Date.now() + Math.max(60, expiresIn) * 1000 - 120_000
  });
};

export async function generatePublicUrl(
  key: string,
  expiresIn: number = Number(process.env.AWS_S3_SIGNED_URL_TTL_SECONDS || 604800)
): Promise<string> {
  const ttl = Math.max(3600, Number(expiresIn) || 604800);
  const cached = getCachedPresignedUrl(key);
  if (cached) return cached;

  try {
    const url = getS3Client().getSignedUrl('getObject', {
      Bucket: BUCKET_NAME,
      Key: key,
      Expires: ttl
    });
    setCachedPresignedUrl(key, url, ttl);
    return url;
  } catch (error) {
    logError('❌ Failed to generate S3 signed URL', error, { key });
    throw error;
  }
}

export type SiteCompletionImageApiItem = {
  key: string;
  publicUrl: string;
  public_url: string;
  url: string;
};

/**
 * List site_completion_image objects under quotation-workflow/{quotationId}/
 * and return fresh GetObject presigned URLs (TTL ≥ 3600s, default 604800s).
 */
export async function listSiteCompletionImagesForQuotation(
  quotationId: string,
  expiresIn: number = Number(process.env.AWS_S3_SIGNED_URL_TTL_SECONDS || 604800)
): Promise<SiteCompletionImageApiItem[]> {
  const id = String(quotationId || '').trim();
  if (!id) return [];

  const prefix = `quotation-workflow/${id}/`;
  const ttl = Math.max(3600, Number(expiresIn) || 604800);
  const out: SiteCompletionImageApiItem[] = [];

  try {
    let ContinuationToken: string | undefined;
    do {
      const listed = await getS3Client()
        .listObjectsV2({
          Bucket: BUCKET_NAME,
          Prefix: prefix,
          ContinuationToken
        })
        .promise();

      for (const obj of listed.Contents || []) {
        const key = String(obj.Key || '').trim();
        if (!key || !key.includes('site_completion_image')) continue;
        const publicUrl = await generatePublicUrl(key, ttl);
        out.push({
          key,
          publicUrl,
          public_url: publicUrl,
          url: publicUrl
        });
      }

      ContinuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
    } while (ContinuationToken);
  } catch (error) {
    logError('❌ Failed to list site completion images', error, { quotationId: id, prefix });
    return out;
  }

  return out;
}

/**
 * Delete a file from S3
 * @param key - S3 key of the file to delete
 */
export async function deleteFileFromS3(key: string): Promise<void> {
  try {
    logInfo('🗑️ Initiating S3 file deletion', { key });

    const deleteParams: AWS.S3.DeleteObjectRequest = {
      Bucket: BUCKET_NAME,
      Key: key,
    };

    await getS3Client().deleteObject(deleteParams).promise();

    logInfo('✅ S3 File Deleted', { s3Key: key });
  } catch (error) {
    logError('❌ Failed to delete S3 file', error, { key });
    throw error;
  }
}

/**
 * Extract S3 key from a URL or path
 * @param urlOrPath - S3 URL or local path
 * @returns S3 key if it's an S3 URL, null otherwise
 */
/** S3 object key from HTTPS URL, or bare stored key (e.g. `visits/123_photo.jpg`). */
export function extractS3KeyOrStoredPath(urlOrPath: string): string | null {
  const trimmed = String(urlOrPath || '').trim();
  if (!trimmed || trimmed.startsWith('blob:') || trimmed.startsWith('data:')) {
    return null;
  }
  const fromUrl = extractS3Key(trimmed);
  if (fromUrl) return fromUrl;
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://') && !trimmed.startsWith('//')) {
    return trimmed.replace(/^\//, '');
  }
  return null;
}

/** Stable value to persist in DB (prefer object key over expiring presigned URL). */
export function persistableMediaReference(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return extractS3KeyOrStoredPath(value);
}

/** Browser-usable URL for private buckets (presigned GET). Never returns unsigned private S3 URLs. */
export async function resolveBrowsableMediaUrl(
  value: unknown,
  expiresIn: number = Number(process.env.AWS_S3_SIGNED_URL_TTL_SECONDS || 604800)
): Promise<string | null> {
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  if (isPresignedS3GetUrl(trimmed)) return trimmed;

  const key = extractS3KeyOrStoredPath(trimmed);
  if (!key) {
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
      return null;
    }
    try {
      return await generatePublicUrl(trimmed.replace(/^\//, ''), expiresIn);
    } catch {
      return null;
    }
  }

  try {
    return await generatePublicUrl(key, expiresIn);
  } catch {
    return null;
  }
}

export async function resolveBrowsableMediaUrls(
  values: unknown,
  expiresIn?: number
): Promise<string[]> {
  if (!Array.isArray(values)) return [];
  const resolved = await Promise.all(values.map((v) => resolveBrowsableMediaUrl(v, expiresIn)));
  return resolved.filter((u): u is string => !!u);
}

/** Deduped presign map keyed by trimmed original value. Same URLs as `resolveBrowsableMediaUrl`. */
/** Cap parallel S3/presign work on fat list pages (§CQ). */
const MEDIA_URL_MAP_CONCURRENCY = 12;

export async function resolveBrowsableMediaUrlMap(
  values: Iterable<unknown>,
  expiresIn?: number
): Promise<Map<string, string | null>> {
  const unique = new Set<string>();
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) unique.add(value.trim());
  }
  const map = new Map<string, string | null>();
  const list = [...unique];
  for (let i = 0; i < list.length; i += MEDIA_URL_MAP_CONCURRENCY) {
    const chunk = list.slice(i, i + MEDIA_URL_MAP_CONCURRENCY);
    await Promise.all(
      chunk.map(async (value) => {
        map.set(value, await resolveBrowsableMediaUrl(value, expiresIn));
      })
    );
  }
  return map;
}

export function extractS3Key(urlOrPath: string): string | null {
  const trimmed = String(urlOrPath || '').trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      const isS3Host = parsed.hostname.includes('amazonaws.com') || parsed.hostname.startsWith('s3.');
      if (isS3Host) {
        return decodeS3UrlPathToKey(parsed.pathname);
      }
      return null;
    } catch {
      // Non-standard URL string; fall back below
    }
    if (trimmed.includes('amazonaws.com') || trimmed.includes('s3.')) {
      const urlParts = trimmed.split('.com/');
      if (urlParts.length > 1) {
        return decodeS3UrlPathToKey(urlParts[1]);
      }
    }
    return null;
  }

  return null;
}

/**
 * Check if a URL/path is an S3 URL
 * @param urlOrPath - URL or path to check
 * @returns true if it's an S3 URL
 */
export function isS3Url(urlOrPath: string): boolean {
  return urlOrPath.includes('amazonaws.com') || urlOrPath.includes('s3.');
}

