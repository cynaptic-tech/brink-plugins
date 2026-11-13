/**
 * HTML entities: escaping what HTML needs (and every non-ASCII character, if asked), and decoding
 * entities, named and numeric. The page decodes with the browser's own parser, which knows all of
 * HTML's names; it comes in `env.decodeEntities`, so tests pass a stand-in.
 *
 * Tested in test/entities.test.mjs.
 */

const NEEDED = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' };

/** An entity, named, decimal or hex, as HTML writes one. */
export const ENTITY = /&(?:[a-z][a-z0-9]{1,31}|#[0-9]{1,7}|#x[0-9a-f]{1,6});/i;

/** Text with what HTML needs escaped, and every character above U+007F as `&#x…;` if `nonAscii`. */
export function escapeHtml(text, nonAscii = false) {
  const pattern = nonAscii ? /[&<>"']|[^\0-\x7f]/gu : /[&<>"']/g;
  return text.replace(pattern, (character) => {
    return NEEDED[character] ?? `&#x${character.codePointAt(0).toString(16).toUpperCase()};`;
  });
}

export default {
  id: 'entities',
  name: 'HTML entities',
  directions: ['encode', 'decode'],
  options: {
    encode: [
      { id: 'escape', label: 'Escape', values: ['needed', 'nonAscii'], labels: ['Only what HTML needs', 'Also non-ASCII'] },
    ],
    decode: [],
  },
  takesFile: false,

  async encode(input, options) {
    return { kind: 'text', text: escapeHtml(input, options.escape === 'nonAscii') };
  },

  /** Once per pass: what's left (`&amp;lt;` decodes to `&lt;`) gets a note and Decode Again. */
  async decode(input, options, env) {
    const text = env.decodeEntities(input);
    const notes = ENTITY.test(text) ? [{ text: 'Still has entities.', action: 'again', label: 'Decode Again' }] : [];
    return { kind: 'text', text, notes };
  },
};
