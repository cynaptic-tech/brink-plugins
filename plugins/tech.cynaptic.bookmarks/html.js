/**
 * Small pieces of HTML handling that the title reader (title.js) and the bookmarks file
 * (bookmarks-file.js) share: decoding character references, reading a tag's attributes, and
 * escaping text for writing HTML. They work on text, not on a DOM, so tests run them in Node
 * (test/html.test.mjs).
 */

/**
 * The named character references titles and bookmarks files use. HTML has over two thousand;
 * these are the ones that turn up in page titles (punctuation, symbols and Latin letters). An
 * unknown one is left as it is.
 */
const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ',
  ndash: '–', mdash: '—', hellip: '…', middot: '·', bull: '•', vert: '|', verbar: '|',
  lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»',
  lsaquo: '‹', rsaquo: '›', prime: '′', Prime: '″', dagger: '†', Dagger: '‡', sect: '§', para: '¶',
  copy: '©', reg: '®', trade: '™', deg: '°', plusmn: '±', times: '×', divide: '÷', minus: '−',
  frac12: '½', frac14: '¼', frac34: '¾', sup2: '²', sup3: '³', micro: 'µ', permil: '‰',
  cent: '¢', pound: '£', euro: '€', yen: '¥', curren: '¤', iexcl: '¡', iquest: '¿',
  larr: '←', rarr: '→', uarr: '↑', darr: '↓', harr: '↔', rArr: '⇒', hearts: '♥', star: '☆',
  shy: '­', zwj: '‍', zwnj: '‌', lrm: '‎', rlm: '‏', thinsp: ' ',
  ensp: ' ', emsp: ' ', colon: ':', comma: ',', period: '.', excl: '!', quest: '?',
  num: '#', percnt: '%', lpar: '(', rpar: ')', ast: '*', plus: '+', sol: '/', bsol: '\\',
  lowbar: '_', grave: '`', tilde: '˜', circ: 'ˆ', hyphen: '‐', dash: '‐', semi: ';', equals: '=',
  commat: '@', lsqb: '[', rsqb: ']', lcub: '{', rcub: '}', Hat: '^', dollar: '$',
  szlig: 'ß', aelig: 'æ', AElig: 'Æ', oelig: 'œ', OElig: 'Œ', oslash: 'ø', Oslash: 'Ø',
  aring: 'å', Aring: 'Å', ccedil: 'ç', Ccedil: 'Ç', eth: 'ð', ETH: 'Ð', thorn: 'þ', THORN: 'Þ',
};

/** Accented letters: `&eacute;` is é, `&Ouml;` is Ö. */
const ACCENTS = { acute: '́', grave: '̀', circ: '̂', uml: '̈', tilde: '̃' };

/** Numeric references to these are replaced, as browsers do: nothing, surrogates, past Unicode. */
const REPLACEMENT = '�';

/**
 * `text` with its character references decoded: `&amp;`, `&#8217;`, `&#x2019;`, `&eacute;`. The
 * semicolon may be missing, as browsers allow; an unknown name stays as it is. In an attribute
 * (`attribute: true`), a name without its semicolon before `=` stays too, as in browsers, so a
 * link's `?a=1&copy=2` keeps its `&copy=`.
 */
export function decodeEntities(text, { attribute = false } = {}) {
  if (!text.includes('&')) return text;
  const pattern = /&(?:#(\d{1,8})|#[xX]([0-9a-fA-F]{1,7})|([a-zA-Z][a-zA-Z0-9]{0,31}))(;?)/g;
  return text.replace(pattern, (match, decimal, hex, name, semicolon, offset) => {
    if (name !== undefined) {
      if (attribute && semicolon === '' && text[offset + match.length] === '=') return match;
      return namedReference(name) ?? match;
    }
    const code = decimal !== undefined ? Number(decimal) : parseInt(hex, 16);
    if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return REPLACEMENT;
    return String.fromCodePoint(code);
  });
}

function namedReference(name) {
  if (Object.hasOwn(NAMED, name)) return NAMED[name];
  const accent = /^([a-zA-Z])(acute|grave|circ|uml|tilde)$/.exec(name);
  if (accent) return (accent[1] + ACCENTS[accent[2]]).normalize('NFC');
  return null;
}

/**
 * The attributes in a start tag's text (what follows its name: ` HREF="…" ADD_DATE=1`), as a
 * map from lower-case name to decoded value. Values can be in double quotes, single quotes or
 * none; an attribute without a value is "".
 */
export function parseAttributes(text) {
  const attributes = new Map();
  for (const match of text.matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    const name = match[1].toLowerCase();
    if (attributes.has(name)) continue; // The first one counts, as in browsers.
    attributes.set(name, decodeEntities(match[2] ?? match[3] ?? match[4] ?? '', { attribute: true }));
  }
  return attributes;
}

/** Runs of white space (new lines and tabs too) as single spaces, trimmed: how a page shows text. */
export function collapseWhitespace(text) {
  return text.replace(/\s+/g, ' ').trim();
}

/** Text with `&`, `<` and `>` escaped, to write as an element's content. */
export function escapeHTML(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Text escaped to write inside a double-quoted attribute value. */
export function escapeAttribute(text) {
  return escapeHTML(text).replace(/"/g, '&quot;');
}
