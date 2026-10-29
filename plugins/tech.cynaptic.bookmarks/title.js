/**
 * A new bookmark's title: its page's `<title>`, fetched once with `brink.fetch`, over https (an
 * http bookmark's page at its https address). The page comes as bytes and is decoded as a browser
 * would (a byte order mark, then the charset its Content-Type names, then a `<meta charset>` near
 * its start, then UTF-8), so titles in older encodings read right. The fetch is passed in, so
 * tests run all of it in Node (test/title.test.mjs).
 */
import { httpsAddress } from './address.js';
import { collapseWhitespace, decodeEntities, parseAttributes } from './html.js';

/** The longest title a bookmark keeps; a page's title rarely comes near it. */
export const TITLE_LIMIT = 500;

/** How much of a page is read for its title: the head comes first, and some pages are huge. */
const READ_LIMIT = 1024 * 1024;

/** Cuts `title` to TITLE_LIMIT characters, with an ellipsis, without splitting a character. */
export function limitTitle(title) {
  const characters = Array.from(title);
  return characters.length <= TITLE_LIMIT ? title : `${characters.slice(0, TITLE_LIMIT - 1).join('').trimEnd()}…`;
}

/**
 * The page's title in its HTML, decoded and with its white space collapsed; null if it has none.
 * A `<title>` inside an SVG image, a script or a comment isn't the page's, so those are passed
 * over. A page whose `<title>` is empty can still name itself for sharing (`og:title`), which
 * counts too.
 */
export function extractTitle(html) {
  const text = html.slice(0, READ_LIMIT)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<(script|style|svg|template|noscript)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ');
  const match = /<title\b[^>]*>([\s\S]*?)(?:<\/title\s*>|$)/i.exec(text);
  let title = match ? collapseWhitespace(decodeEntities(match[1])) : '';
  if (title === '') {
    for (const meta of text.matchAll(/<meta\b([^>]*)>/gi)) {
      const attributes = parseAttributes(meta[1]);
      const name = (attributes.get('property') ?? attributes.get('name') ?? '').toLowerCase();
      if (name === 'og:title' || name === 'twitter:title') {
        title = collapseWhitespace(attributes.get('content') ?? '');
        if (title !== '') break;
      }
    }
  }
  return title === '' ? null : limitTitle(title);
}

// MARK: - Decoding a page

/** The charset a Content-Type names ("text/html; charset=Shift_JIS"), or null. */
export function charsetFromContentType(contentType) {
  const match = /;\s*charset\s*=\s*["']?([^"';\s]+)/i.exec(contentType ?? '');
  return match ? match[1].toLowerCase() : null;
}

/** The encoding a byte order mark at the start of `bytes` says, or null. */
function charsetFromBOM(bytes) {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  return null;
}

/**
 * The charset a `<meta charset>` or `<meta http-equiv="Content-Type">` in the page's first 1024
 * bytes names, as browsers look for it; null if there's none. A page read as ASCII to find it
 * can't really be UTF-16, so that's taken as UTF-8.
 */
export function charsetFromMeta(bytes) {
  const start = String.fromCharCode(...bytes.subarray(0, 1024));
  for (const meta of start.replace(/<!--[\s\S]*?-->/g, ' ').matchAll(/<meta\b([^>]*)>/gi)) {
    const attributes = parseAttributes(meta[1]);
    let charset = attributes.get('charset') ?? null;
    if (charset === null && (attributes.get('http-equiv') ?? '').toLowerCase() === 'content-type') {
      charset = /charset\s*=\s*["']?([^"';\s]+)/i.exec(attributes.get('content') ?? '')?.[1] ?? null;
    }
    if (charset) {
      const label = charset.trim().toLowerCase();
      return label.startsWith('utf-16') ? 'utf-8' : label;
    }
  }
  return null;
}

/** A page's bytes as text, in the encoding a browser would pick for it. */
export function decodePage(bytes, contentType) {
  const charset = charsetFromBOM(bytes) ?? charsetFromContentType(contentType) ?? charsetFromMeta(bytes) ?? 'utf-8';
  let decoder;
  try {
    decoder = new TextDecoder(charset);
  } catch {
    decoder = new TextDecoder('utf-8'); // A charset no one knows.
  }
  return decoder.decode(bytes);
}

/** Base64 (as `brink.fetch` gives a body with `responseType: "base64"`) as bytes. */
export function bytesFromBase64(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// MARK: - Fetching

/**
 * Fetches the page at `address` with `fetch` (`brink.fetch`), at its https address, and resolves
 * to its title, or null if it isn't a web page, the server says no, or the response isn't HTML
 * (a PDF, an image). Rejects as `brink.fetch` does when the request fails: an http site without
 * https, say, which then keeps showing its address.
 */
export async function fetchTitle(address, fetch) {
  const https = httpsAddress(address);
  if (https === null) return null;
  const response = await fetch(https, {
    headers: { Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1' },
    responseType: 'base64',
  });
  if (response.status < 200 || response.status > 299) return null;
  const contentType = String(response.headers?.['content-type'] ?? '').toLowerCase();
  if (contentType !== '' && !/html|xml/.test(contentType)) return null;
  return extractTitle(decodePage(bytesFromBase64(response.body ?? ''), contentType));
}
