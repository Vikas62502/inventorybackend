import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { isHeicExtension } from './uploadMimeTypes';

const execFileAsync = promisify(execFile);

const isHeicUpload = (file: { mimetype?: string; originalname?: string }) => {
  const mime = String(file.mimetype || '').toLowerCase();
  return mime === 'image/heic' || mime === 'image/heif' || isHeicExtension(file.originalname || '');
};

const jpegName = (filename: string) => {
  const base = path.basename(filename || 'visit-photo', path.extname(filename || ''));
  return `${base || 'visit-photo'}.jpg`;
};

async function convertWithHeicConvert(buffer: Buffer): Promise<Buffer | null> {
  try {
    // Optional dependency. JPEG output is what browsers can preview after upload.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const convert = require('heic-convert') as (input: {
      buffer: Buffer;
      format: 'JPEG' | 'PNG';
      quality?: number;
    }) => Promise<ArrayBuffer>;
    const output = await convert({ buffer, format: 'JPEG', quality: 0.9 });
    return Buffer.from(output);
  } catch {
    return null;
  }
}

async function convertWithSips(buffer: Buffer, filename: string): Promise<Buffer | null> {
  if (process.platform !== 'darwin') return null;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'visit-heic-'));
  const inputPath = path.join(dir, path.basename(filename || 'photo.heic'));
  const outputPath = path.join(dir, 'photo.jpg');
  try {
    await fs.writeFile(inputPath, buffer);
    await execFileAsync('sips', ['-s', 'format', 'jpeg', inputPath, '--out', outputPath]);
    return await fs.readFile(outputPath);
  } catch {
    return null;
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** Store a browser-previewable JPEG when the visitor uploads HEIC/HEIF. */
export async function prepareVisitImageForStorage(file: {
  buffer: Buffer;
  originalname?: string;
  mimetype?: string;
}): Promise<{ buffer: Buffer; filename: string }> {
  const filename = file.originalname || 'visit-photo.jpg';
  if (!isHeicUpload(file)) {
    return { buffer: file.buffer, filename };
  }

  const converted = (await convertWithHeicConvert(file.buffer)) || (await convertWithSips(file.buffer, filename));
  if (!converted?.length) {
    return { buffer: file.buffer, filename };
  }
  return { buffer: converted, filename: jpegName(filename) };
}

export const VISIT_UPLOAD_FIELDS = new Set(['images', 'rowDiagramImage', 'meterImage', 'geotagImage']);

export function resolveVisitUploadField(body: Record<string, unknown> | undefined, fileFieldName?: string): string {
  const raw = String(body?.field || body?.fieldName || body?.field_name || body?.type || '').trim();
  const aliases: Record<string, string> = {
    images: 'images',
    image: 'images',
    site: 'images',
    siteImage: 'images',
    siteImages: 'images',
    site_image: 'images',
    site_images: 'images',
    rowDiagram: 'rowDiagramImage',
    rowDiagramImage: 'rowDiagramImage',
    row_diagram: 'rowDiagramImage',
    row_diagram_image: 'rowDiagramImage',
    meter: 'meterImage',
    meterImage: 'meterImage',
    meter_image: 'meterImage',
    geotag: 'geotagImage',
    geotagImage: 'geotagImage',
    geotag_image: 'geotagImage',
    visitorGeotagImage: 'geotagImage',
    visitor_geotag_image: 'geotagImage'
  };
  if (raw && aliases[raw]) return aliases[raw];
  const fromFile = String(fileFieldName || '').trim();
  if (fromFile && aliases[fromFile]) return aliases[fromFile];
  return raw;
}
