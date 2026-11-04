/**
 * The Mac's locale as a tag `Intl` takes, from `brink.locale.identifier`. Brink 0.2 can give it
 * with an underscore ("en_US"), which `Intl` refuses with a RangeError, so that's mended; anything
 * else it can't read is undefined, the page's own locale.
 *
 * Tested in test/locale.test.mjs.
 */
export function localeTag(identifier) {
  if (typeof identifier !== 'string' || identifier === '') return undefined;
  try {
    return Intl.getCanonicalLocales(identifier.replaceAll('_', '-'))[0];
  } catch {
    return undefined;
  }
}
