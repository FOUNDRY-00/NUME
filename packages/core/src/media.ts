/**
 * Media safety and thumbnail primitives (Phase 21). Dependency-free:
 * heuristic malware scanning (EICAR signature, executable/script payloads),
 * image dimension parsing (PNG/GIF/JPEG/WebP) and a minimal PNG encoder for
 * placeholder thumbnails. Pixel-accurate transcoding needs an image codec
 * and stays future work.
 */
import { deflateSync } from 'node:zlib';

export interface MediaScanResult {
  status: 'clean' | 'infected';
  detail: Record<string, unknown>;
}

export const EICAR_TEST_STRING =
  'X5O!P%@AP[4' + String.fromCharCode(92) + 'PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

/**
 * Heuristic scan: catches the EICAR antivirus test string, Windows/ELF
 * executable headers, shebang scripts and embedded script payloads. A real
 * engine (e.g. ClamAV) can replace this behind the same interface.
 */
export function scanMediaBytes(bytes: Buffer): MediaScanResult {
  const findings: string[] = [];
  if (bytes.includes(Buffer.from(EICAR_TEST_STRING, 'latin1'))) findings.push('eicar_test_signature');
  if (bytes.length >= 2 && ((bytes[0] === 0x4d && bytes[1] === 0x5a) || (bytes[0] === 0x7f && bytes[1] === 0x45))) {
    findings.push('executable_header');
  }
  if (bytes.length >= 2 && bytes[0] === 0x23 && bytes[1] === 0x21) findings.push('script_header');
  const latin = bytes.toString('latin1');
  if (/<\s*script/i.test(latin)) findings.push('script_payload');
  if (findings.length === 0) return { status: 'clean', detail: { scanner: 'nume-heuristic-1' } };
  return { status: 'infected', detail: { scanner: 'nume-heuristic-1', findings } };
}

export interface ImageDimensions {
  width: number;
  height: number;
}

/** Parse intrinsic dimensions from PNG, GIF, JPEG and WebP (VP8X) headers. */
export function imageDimensions(bytes: Buffer): ImageDimensions | null {
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
    return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.length >= 10 && bytes.toString('latin1', 0, 6).startsWith('GIF')) {
    return { width: bytes.readUInt16LE(6), height: bytes.readUInt16LE(8) };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      const marker = bytes[offset + 1]!;
      const len = bytes.readUInt16BE(offset + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { height: bytes.readUInt16BE(offset + 5), width: bytes.readUInt16BE(offset + 7) };
      }
      if (len < 2) return null;
      offset += 2 + len;
    }
    return null;
  }
  if (bytes.length >= 30 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
    if (bytes.toString('latin1', 12, 16) === 'VP8X') {
      const w = 1 + (bytes[24]! | (bytes[25]! << 8) | (bytes[26]! << 16));
      const h = 1 + (bytes[27]! | (bytes[28]! << 8) | (bytes[29]! << 16));
      return { width: w, height: h };
    }
  }
  return null;
}

/** Bounded thumbnail plan: keep aspect ratio, cap the long edge at maxDim. */
export function planThumbSize(width: number, height: number, maxDim = 320): ImageDimensions {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (w <= maxDim && h <= maxDim) return { width: w, height: h };
  const scale = Math.min(maxDim / w, maxDim / h);
  return { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) === 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/**
 * Encode a minimal valid truecolor PNG (single solid color) used as the
 * placeholder thumbnail for scanned, clean images.
 */
export function encodePngThumbnail(width: number, height: number, color: [number, number, number] = [88, 99, 122]): Buffer {
  const w = Math.max(1, Math.min(Math.round(width), 4096));
  const h = Math.max(1, Math.min(Math.round(height), 4096));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // truecolor
  const row = Buffer.alloc(1 + w * 3);
  row[0] = 0; // filter: none
  for (let x = 0; x < w; x++) {
    row[1 + x * 3] = color[0];
    row[2 + x * 3] = color[1];
    row[3 + x * 3] = color[2];
  }
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
