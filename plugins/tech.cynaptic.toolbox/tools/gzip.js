/**
 * gzip + Base64, for the compressed blobs in logs, cookies and config: Base64 to gzip, zlib or
 * raw deflate data, decompressed, at most 10 MB of it against zip bombs; and text or a file
 * compressed and in Base64.
 *
 * Tested in test/gzip.test.mjs.
 */
import { SIZE_LIMIT, ToolError, base64FromBytes, bytesFromBase64, inputBytes } from '../bytes.js';
import { findBase64 } from './base64.js';

/** The formats as `CompressionStream` names them, by their names here. */
const STREAM_FORMATS = { gzip: 'gzip', zlib: 'deflate', deflate: 'deflate-raw' };

/** The format `bytes` look like from their first bytes: gzip (1F 8B), zlib (78 01, 5E, 9C or DA), or raw deflate. */
export function sniffFormat(bytes) {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) return 'gzip';
  if (bytes[0] === 0x78 && [0x01, 0x5e, 0x9c, 0xda].includes(bytes[1])) return 'zlib';
  return 'deflate';
}

/** Chunks as one array. */
function join(chunks, length) {
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

/**
 * Bytes through a compression or decompression stream, read a chunk at a time and stopped once
 * there are `limit` bytes. Resolves to `{ bytes, cut }`; rejects if the data isn't the format's.
 */
export async function throughStream(bytes, stream, limit = Infinity) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const chunks = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return { bytes: join(chunks, length), cut: false };
    if (length + value.length > limit) {
      chunks.push(value.subarray(0, limit - length));
      reader.cancel().catch(() => {});
      return { bytes: join(chunks, limit), cut: true };
    }
    chunks.push(value);
    length += value.length;
  }
}

/**
 * Compressed bytes decompressed: the format they look like first, then the others. At most
 * `limit` bytes come out. A `ToolError` when they aren't any of them.
 */
export async function decompress(bytes, limit = SIZE_LIMIT) {
  const first = sniffFormat(bytes);
  const order = [first, ...['gzip', 'zlib', 'deflate'].filter((format) => format !== first)];
  for (const format of order) {
    try {
      const result = await throughStream(bytes, new DecompressionStream(STREAM_FORMATS[format]), limit);
      return { ...result, format };
    } catch {
      // The next format.
    }
  }
  throw new ToolError('Not gzip, zlib or deflate data');
}

/** Bytes compressed in a format: gzip, zlib or deflate (raw). */
export async function compress(bytes, format = 'gzip') {
  return (await throughStream(bytes, new CompressionStream(STREAM_FORMATS[format]))).bytes;
}

export default {
  id: 'gzip',
  name: 'gzip + Base64',
  directions: ['encode', 'decode'],
  options: {
    encode: [
      { id: 'format', label: 'Format', values: ['gzip', 'zlib', 'deflate'], labels: ['gzip', 'zlib', 'Raw deflate'] },
    ],
    decode: [],
  },
  takesFile: true,

  async encode(input, options) {
    return { kind: 'text', text: base64FromBytes(await compress(inputBytes(input), options.format)) };
  },

  async decode(input) {
    const { start, end } = findBase64(input);
    const compressed = bytesFromBase64(input, start, end);
    const { bytes, cut } = await decompress(compressed);
    const notes = cut ? [{ text: 'Output cut at 10 MB.' }] : [];
    return { kind: 'bytes', bytes, notes };
  },
};
