/**
 * Just enough of the zip format for publishing packages: writing the same files always gives the
 * same bytes (entries sorted by path, one fixed timestamp, fixed permissions), and reading what
 * that writing makes, to compare a published zip's files with a package's. Files are deflated,
 * or stored when deflating wouldn't make them smaller. No folders, comments, extra fields or
 * Zip64: Brink's reader (BrinkCore's ZipArchive) takes stored and deflated files, as most do.
 */
import zlib from 'node:zlib';

/** 1980-01-01 00:00:00, the earliest time a zip can hold, in its DOS form: every entry gets it. */
const DOS_TIME = 0;
const DOS_DATE = (0 << 9) | (1 << 5) | 1;
/** -rw-r--r--, as a Unix file mode in the upper half of the external attributes. */
const FILE_ATTRIBUTES = (0o100644 << 16) >>> 0;
/** Made by Unix (3), zip 3.0 (30); version 2.0 is needed to extract (deflate). */
const MADE_BY = 0x031e;
const NEEDED = 20;
/** General purpose flag 11: names are UTF-8. */
const UTF8_NAMES = 0x0800;
const STORED = 0;
const DEFLATED = 8;
/** The most entries and bytes a zip without Zip64 can hold. */
const MAX_ENTRIES = 0xffff;
const MAX_BYTES = 0xffffffff;

const CRC_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

/** The CRC-32 zip checks each file with. (`zlib.crc32` would do, but needs Node 22.2.) */
export function crc32(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * A zip of `files` (`[{ path, data }]`, `path` relative with `/` between folders, `data` a Buffer),
 * as a Buffer. The same files give the same bytes, in whatever order they come.
 */
export function writeZip(files) {
  const sorted = [...files].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  if (sorted.length > MAX_ENTRIES) throw new Error(`A zip holds at most ${MAX_ENTRIES} files.`);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].path === sorted[i - 1].path) throw new Error(`"${sorted[i].path}" is in the zip twice.`);
  }

  const parts = [];
  const directory = [];
  let offset = 0;
  for (const { path, data } of sorted) {
    checkPath(path);
    const name = Buffer.from(path, 'utf8');
    const crc = crc32(data);
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const [method, body] = deflated.length < data.length ? [DEFLATED, deflated] : [STORED, data];

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(NEEDED, 4);
    local.writeUInt16LE(UTF8_NAMES, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(DOS_TIME, 10);
    local.writeUInt16LE(DOS_DATE, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28); // extra
    parts.push(local, name, body);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(MADE_BY, 4);
    central.writeUInt16LE(NEEDED, 6);
    central.writeUInt16LE(UTF8_NAMES, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(DOS_TIME, 12);
    central.writeUInt16LE(DOS_DATE, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    // Extra, comment, disk and internal attributes stay 0.
    central.writeUInt32LE(FILE_ATTRIBUTES, 38);
    central.writeUInt32LE(offset, 42);
    directory.push(central, name);

    offset += local.length + name.length + body.length;
    if (offset > MAX_BYTES) throw new Error('The zip would be over 4 GB.');
  }

  const directorySize = directory.reduce((total, part) => total + part.length, 0);
  if (offset + directorySize > MAX_BYTES) throw new Error('The zip would be over 4 GB.');
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  // Disk numbers stay 0.
  end.writeUInt16LE(sorted.length, 8);
  end.writeUInt16LE(sorted.length, 10);
  end.writeUInt32LE(directorySize, 12);
  end.writeUInt32LE(offset, 16);
  // No comment.
  return Buffer.concat([...parts, ...directory, end]);
}

/** A path a zip entry can have: relative, with no empty, `.` or `..` parts. */
function checkPath(path) {
  const parts = path.split('/');
  if (path === '' || path.includes('\\') || parts.some((part) => part === '' || part === '.' || part === '..')) {
    throw new Error(`"${path}" isn't a path a zip entry can have.`);
  }
}

/**
 * The files in a zip, `[{ path, data }]` in the order of its central directory, each checked
 * against its CRC. Reads stored and deflated files; throws on anything else, or a damaged zip.
 */
export function readZip(zip) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end === -1 || end + 22 > zip.length) throw new Error('This isn\'t a zip.');
  const count = zip.readUInt16LE(end + 10);
  let position = zip.readUInt32LE(end + 16);
  const files = [];
  for (let i = 0; i < count; i++) {
    if (position + 46 > zip.length || zip.readUInt32LE(position) !== 0x02014b50) throw new Error('The zip\'s directory is damaged.');
    const method = zip.readUInt16LE(position + 10);
    const crc = zip.readUInt32LE(position + 16);
    const compressedSize = zip.readUInt32LE(position + 20);
    const size = zip.readUInt32LE(position + 24);
    const nameLength = zip.readUInt16LE(position + 28);
    const otherLength = zip.readUInt16LE(position + 30) + zip.readUInt16LE(position + 32);
    const localOffset = zip.readUInt32LE(position + 42);
    const path = zip.subarray(position + 46, position + 46 + nameLength).toString('utf8');
    position += 46 + nameLength + otherLength;
    if (path.endsWith('/')) continue;

    if (localOffset + 30 > zip.length || zip.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`"${path}" in the zip is damaged.`);
    const start = localOffset + 30 + zip.readUInt16LE(localOffset + 26) + zip.readUInt16LE(localOffset + 28);
    const body = zip.subarray(start, start + compressedSize);
    let data;
    if (method === STORED) data = Buffer.from(body);
    else if (method === DEFLATED) data = zlib.inflateRawSync(body);
    else throw new Error(`"${path}" in the zip is compressed with method ${method}, which isn't read here.`);
    if (data.length !== size || crc32(data) !== crc) throw new Error(`"${path}" in the zip is damaged.`);
    files.push({ path, data });
  }
  return files;
}

/** Whether two lists of files (from `readZip`, or as given to `writeZip`) hold the same paths and bytes. */
export function sameFiles(a, b) {
  if (a.length !== b.length) return false;
  const byPath = new Map(a.map((file) => [file.path, file.data]));
  return b.every((file) => byPath.has(file.path) && byPath.get(file.path).equals(file.data));
}
