/**
 * Media pipeline completion (Phase 21): consumes media.uploaded outbox
 * events, runs the heuristic malware scan, extracts image dimensions and
 * writes a placeholder PNG thumbnail for clean images. Bytes live on the
 * server-owned MEDIA_ROOT volume; metadata lands in Postgres.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import {
  encodePngThumbnail,
  imageDimensions,
  planThumbSize,
  scanMediaBytes,
  type DbPool,
  type OutboxEvent,
  type OutboxHandler,
} from '@nume/core';

export interface MediaHandlerOptions {
  mediaRoot: string;
}

async function generateThumbnail(
  bytes: Buffer,
  targetWidth: number,
  targetHeight: number,
): Promise<Buffer> {
  try {
    return await sharp(bytes)
      .rotate()
      .resize(targetWidth, targetHeight, { fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer();
  } catch {
    return encodePngThumbnail(targetWidth, targetHeight);
  }
}

export function createMediaHandlers(pool: DbPool, options: MediaHandlerOptions): Record<string, OutboxHandler> {
  const { mediaRoot } = options;
  return {
    'media.uploaded': async (event: OutboxEvent) => {
      const p = (event.payload ?? {}) as { mediaId?: string };
      if (!p.mediaId) return;
      const res = await pool.query<{ id: string; kind: string; storage_path: string; scan_status: string }>(
        'SELECT id, kind, storage_path, scan_status FROM media_files WHERE id = $1',
        [p.mediaId],
      );
      const row = res.rows[0];
      if (!row || row.scan_status !== 'pending') return;
      let bytes: Buffer;
      try {
        bytes = await readFile(join(mediaRoot, row.storage_path));
      } catch {
        return;
      }
      const scan = scanMediaBytes(bytes);
      let dims = row.kind === 'image' ? imageDimensions(bytes) : null;
      if (row.kind === 'image' && !dims && scan.status === 'clean') {
        try {
          const meta = await sharp(bytes).metadata();
          if (meta.width && meta.height) dims = { width: meta.width, height: meta.height };
        } catch {
          // keep null if undecodable
        }
      }
      await pool.query(
        'UPDATE media_files SET scan_status = $2, scan_detail = $3::jsonb, width = $4, height = $5 WHERE id = $1',
        [row.id, scan.status, JSON.stringify({ ...scan.detail, dimensions: dims }), dims ? dims.width : null, dims ? dims.height : null],
      );
      if (row.kind === 'image' && scan.status === 'clean' && dims) {
        const plan = planThumbSize(dims.width, dims.height);
        const thumb = await generateThumbnail(bytes, plan.width, plan.height);
        const thumbRel = row.storage_path + '.thumb.png';
        const abs = join(mediaRoot, thumbRel);
        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, thumb);
        await pool.query('UPDATE media_files SET thumb_path = $2 WHERE id = $1', [row.id, thumbRel]);
      }
    },
  };
}
