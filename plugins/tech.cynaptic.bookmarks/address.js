/**
 * Addresses as bookmarks take them: reading one from pasted or dropped text (any scheme Brink
 * opens: `https:`, `http:`, `mailto:`, `zoommtg:`, `obsidian:`), how one shows while its page's
 * title isn't known, and where its site's icon is. A bookmark to an http site opens at its http
 * address, but its title and icon are fetched only over https, as Brink fetches nothing over
 * plain http. Tested in test/address.test.mjs.
 */

/**
 * Schemes that aren't bookmarked: Brink never opens `javascript:`, `data:`, `blob:`, `file:` or
 * `about:` (docs/api.md › `brink.open`), and Firefox's `place:` queries ("Most Visited") mean
 * nothing outside Firefox.
 */
const NOT_BOOKMARKED = new Set(['javascript:', 'data:', 'blob:', 'file:', 'about:', 'place:', 'brink-plugin:']);

/** The longest address a bookmark keeps, so one bookmark can't fill a folder's storage. */
export const ADDRESS_LIMIT = 32 * 1024;

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
/**
 * A host and port without a scheme ("localhost:8080/x", "example.com:8443"), which URL would read
 * as a scheme. A host has a dot in it (or is localhost), so "tel:5551234" is still a scheme.
 */
const HOST_AND_PORT = /^(?:localhost|[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+):\d{1,5}(?:[/?#]|$)/iu;
/** A web address without its scheme: "example.com", "www.example.co.uk/page?q=1", "localhost:3000". */
const BARE_WEB_ADDRESS = /^(?:(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}|localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?(?:[/?#]\S*)?$/iu;
/** An email address by itself, bookmarked as a `mailto:` link. */
const EMAIL = /^[^\s@/:<>()]+@(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}$/u;

/**
 * The address in `text` as a URL string, or null if it isn't one. Takes any scheme that Brink
 * opens, a web address without its scheme ("example.com/page", which gets `https://`), and an
 * email address (which gets `mailto:`). White space around it doesn't count.
 */
export function parseAddress(text) {
  if (typeof text !== 'string') return null;
  const value = text.trim();
  if (value === '' || value.length > ADDRESS_LIMIT) return null;

  let candidate;
  if (EMAIL.test(value)) {
    candidate = `mailto:${value}`;
  } else if (SCHEME.test(value) && !HOST_AND_PORT.test(value)) {
    candidate = value;
  } else if (BARE_WEB_ADDRESS.test(value)) {
    candidate = `https://${value}`;
  } else {
    return null;
  }

  let url;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (NOT_BOOKMARKED.has(url.protocol)) return null;
  if (isWeb(url) && url.hostname === '') return null;
  // "https:example.com" and the like: a web address needs its slashes, or it isn't what was meant.
  if (isWeb(url) && !/^[a-z]+:\/\//i.test(candidate)) return null;
  if (url.href.length > ADDRESS_LIMIT) return null;
  return url.href;
}

/**
 * The addresses in dropped or pasted text: one per line, as a `text/uri-list` or a list of links
 * holds them. Lines that aren't addresses (and a uri-list's `#` comments) are left out.
 */
export function addressesIn(text) {
  if (typeof text !== 'string') return [];
  const found = [];
  for (const line of text.split(/\r?\n/)) {
    const value = line.trim();
    if (value === '' || value.startsWith('#')) continue;
    const address = parseAddress(value);
    if (address !== null && !found.includes(address)) found.push(address);
  }
  return found;
}

function isWeb(url) {
  return url.protocol === 'http:' || url.protocol === 'https:';
}

/** A URL object for `address`, or null. */
function urlOf(address) {
  try {
    return new URL(address);
  } catch {
    return null;
  }
}

/** Whether `address` is a web page, whose title can be fetched with `brink.fetch`. */
export function isWebAddress(address) {
  const url = urlOf(address);
  return url !== null && isWeb(url);
}

/**
 * Where a web page's title and icon are fetched from: its https address, which for an http one is
 * the same address with `https:` ("http://example.com:8080/a" is "https://example.com:8080/a").
 * Null for an address that isn't a web page.
 */
export function httpsAddress(address) {
  const url = urlOf(address);
  if (url === null || !isWeb(url)) return null;
  url.protocol = 'https:';
  return url.href;
}

/**
 * The address as a bookmark shows it until its page's title is known: a web address without its
 * scheme and a lone trailing slash ("example.com/docs"), an email address without `mailto:`, and
 * any other address as it is. Escapes like `%20` are decoded where that's safe.
 */
export function displayAddress(address) {
  const url = urlOf(address);
  if (url === null) return address;
  let text;
  if (isWeb(url)) {
    text = url.host + (url.pathname === '/' ? '' : url.pathname) + url.search + url.hash;
  } else if (url.protocol === 'mailto:') {
    text = address.slice('mailto:'.length);
  } else {
    return address;
  }
  try {
    return decodeURI(text);
  } catch {
    return text;
  }
}

/**
 * Where the site's icon is: `/favicon.ico` at the site, always over https (a plugin's page loads
 * images only over https), at the port the address names. Null for an address that isn't a web
 * page.
 */
export function faviconURL(address) {
  const https = httpsAddress(address);
  return https === null ? null : `${new URL(https).origin}/favicon.ico`;
}

/** Which generic icon a bookmark gets when its site has none: "web", "mail" or "link". */
export function iconKind(address) {
  const url = urlOf(address);
  if (url !== null && isWeb(url)) return 'web';
  if (url !== null && url.protocol === 'mailto:') return 'mail';
  return 'link';
}
