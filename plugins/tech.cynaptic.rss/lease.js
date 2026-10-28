/**
 * Leases, so that two open RSS tabs don't fetch the same feed at once. Each tab has a random ID;
 * before fetching a feed it writes `{ tab, until }` under the feed's lease key in
 * `storage.local`, waits a moment for another tab's write to land, and reads it back: only if
 * it's still its own does it fetch. A lease ends when the fetch does, or by itself after a while,
 * if its tab closed partway. Storage has no compare-and-swap, so this makes fetching twice
 * unlikely rather than impossible, which is all it needs: a second fetch is a wasted request,
 * not a wrong one. Tested in test/lease.test.mjs.
 */

/** How long a lease lasts if it isn't released: longer than a fetch can take (30 seconds), with room to queue. */
export const LEASE_TIME = 90 * 1000;
/** How long to wait between writing a lease and reading it back. */
export const SETTLE_TIME = 150;

/** Whether a stored lease is held by another tab than `tab` at `now`. */
export function heldByOther(lease, tab, now) {
  return Boolean(lease) && lease.tab !== tab && typeof lease.until === 'number' && lease.until > now;
}

/**
 * Takes the lease under `key` for `tab`, resolving to whether it got it. `local` is
 * `brink.storage.local` (or a stand-in), `now()` the time and `sleep(ms)` a wait.
 */
export async function takeLease(local, key, tab, { now, sleep, time = LEASE_TIME, settle = SETTLE_TIME }) {
  if (heldByOther(await local.get(key), tab, now())) return false;
  await local.set(key, { tab, until: now() + time });
  await sleep(settle);
  const check = await local.get(key);
  return check?.tab === tab;
}

/** Gives up the lease under `key`, if `tab` still holds it. */
export async function releaseLease(local, key, tab) {
  const lease = await local.get(key);
  if (lease?.tab === tab) await local.remove(key);
}
