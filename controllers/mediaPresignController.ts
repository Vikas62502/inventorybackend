import { Request, Response } from 'express';
import { logError } from '../utils/loggerHelper';
import {
  isPresignedS3GetUrl,
  resolveBrowsableMediaUrl
} from '../utils/s3Service';
import { VISIT_MEDIA_PRESIGN_TTL_SECONDS } from '../utils/visitApiFormat';

/**
 * §DE — Optional FE helper for private S3 keys / URLs (visit Completion details).
 * GET /media/presign-url?url=…  (alias: /files/presigned-url)
 * Not scoped to quotation-documents — works for visits/… keys too.
 */

export const getMediaPresignUrl = async (req: Request, res: Response): Promise<void> => {
  try {
    if (!req.dealer && !req.user && !req.visitor) {
      res.status(401).json({
        success: false,
        error: { code: 'AUTH_003', message: 'User not authenticated' }
      });
      return;
    }

    const raw = String(
      req.query.url ?? req.query.fileUrl ?? req.query.file_url ?? req.query.key ?? ''
    ).trim();
    if (!raw) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'url query parameter is required',
          details: [{ field: 'url', message: 'Provide a private S3 URL or object key' }]
        }
      });
      return;
    }

    if (isPresignedS3GetUrl(raw)) {
      res.json({
        success: true,
        data: {
          publicUrl: raw,
          signedUrl: raw,
          viewUrl: raw,
          url: raw,
          public_url: raw,
          signed_url: raw,
          view_url: raw
        }
      });
      return;
    }

    const openable = await resolveBrowsableMediaUrl(raw, VISIT_MEDIA_PRESIGN_TTL_SECONDS);
    if (!openable) {
      res.status(400).json({
        success: false,
        error: {
          code: 'VAL_002',
          message: 'Could not resolve a browsable URL for the given media reference'
        }
      });
      return;
    }

    res.json({
      success: true,
      data: {
        publicUrl: openable,
        signedUrl: openable,
        viewUrl: openable,
        url: openable,
        public_url: openable,
        signed_url: openable,
        view_url: openable
      }
    });
  } catch (error) {
    logError('Media presign URL error', error);
    res.status(500).json({
      success: false,
      error: { code: 'SYS_001', message: 'Internal server error' }
    });
  }
};
