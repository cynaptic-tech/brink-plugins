/**
 * IDs for feeds, articles and folders. Tested in test/ids.test.mjs.
 *
 * - A feed's ID is a hash of the URL it was first added with. It names the feed's keys in storage
 *   and stays the same when the feed moves (a 301 changes its URL, not its ID); the same URL added
 *   on two Macs gets the same ID.
 * - An article's ID is the feed's own (RSS `guid`, Atom `id`, JSON Feed `id`), else its link,
 *   else a hash of its title and date. Read marks name articles by it, so a mark still applies to
 *   an article fetched again later, or first fetched on another Mac.
 */

/** IDs longer than this are kept as a hash, so read marks stay small. */
export const ID_LIMIT = 200;

const FNV_OFFSET = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const MASK = (1n << 64n) - 1n;
const encoder = new TextEncoder();

/** The 64-bit FNV-1a hash of `text`'s UTF-8 bytes, in base 36 (up to 13 characters). Stable everywhere. */
export function hash(text) {
  let value = FNV_OFFSET;
  for (const byte of encoder.encode(text)) {
    value = ((value ^ BigInt(byte)) * FNV_PRIME) & MASK;
  }
  return value.toString(36);
}

/** The ID of a feed first added with `url`. */
export function feedId(url) {
  return hash(url);
}

/**
 * An article's ID from what its feed says about it: `guid` (or Atom's `id`), `link`, and, for
 * an item with neither, its `title` and `dateText` as the feed wrote them (or, with no title or
 * date either, its `summary`). A hash is marked with a leading `#`.
 */
export function articleId({ guid = '', link = '', title = '', dateText = '', summary = '' }) {
  const own = guid.trim() || link.trim();
  if (own !== '') return own.length > ID_LIMIT ? `#${hash(own)}` : own;
  const described = title.trim() || dateText.trim() ? `${title.trim()}\n${dateText.trim()}` : summary.trim();
  return `#${hash(described)}`;
}

/** A random ID for a folder, or for a tab's leases: 13 letters and digits. */
export function randomId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let value = 0n;
  for (const byte of bytes) value = (value << 8n) | BigInt(byte);
  return value.toString(36).padStart(13, '0');
}
