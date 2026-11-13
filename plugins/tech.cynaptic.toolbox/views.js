/**
 * The output's views: text, a hex dump of binary data (with a preview for an image), a JWT's
 * parts, the Unicode breakdown and a query string's table. Each `render…` function fills a
 * container element and touches nothing else; the rest here is plain data, tested in Node.
 *
 * Tested in test/views.test.mjs.
 */
import { fileType } from './bytes.js';

/** How much of binary data the hex dump shows. */
export const DUMP_LIMIT = 4096;

/**
 * Bytes as a hex dump: per line, the offset, 16 bytes and their ASCII (a dot for what isn't
 * printable). The first `limit` bytes only.
 */
export function hexDump(bytes, limit = DUMP_LIMIT) {
  const lines = [];
  const end = Math.min(bytes.length, limit);
  for (let offset = 0; offset < end; offset += 16) {
    const row = bytes.subarray(offset, Math.min(offset + 16, end));
    let hex = '';
    let ascii = '';
    for (let i = 0; i < 16; i++) {
      if (i === 8) hex += ' ';
      if (i < row.length) {
        hex += `${row[i].toString(16).padStart(2, '0')} `;
        ascii += row[i] >= 0x20 && row[i] < 0x7f ? String.fromCharCode(row[i]) : '.';
      } else {
        hex += '   ';
      }
    }
    lines.push(`${offset.toString(16).padStart(8, '0')}  ${hex} ${ascii}`);
  }
  return lines.join('\n');
}

/** An image's type from its first bytes: PNG, JPEG, GIF or WebP; null for anything else. */
export function imageType(bytes) {
  const mime = fileType(bytes)?.mime;
  return mime?.startsWith('image/') ? mime : null;
}

/** The name Save… suggests for binary data: a known file type's extension, else .bin. */
export function saveName(bytes) {
  return `decoded.${fileType(bytes)?.extension ?? 'bin'}`;
}

/** A size as people read it: "812 bytes", "182 KB", "3.4 MB". */
export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes.toLocaleString('en-US')} byte${bytes === 1 ? '' : 's'}`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024).toLocaleString('en-US')} KB`;
  const megabytes = bytes / 1024 / 1024;
  return `${megabytes < 10 ? megabytes.toFixed(1) : Math.round(megabytes)} MB`;
}

/** A count with its noun: "1 character", "1,204 characters". */
export function plural(count, noun) {
  return `${count.toLocaleString('en-US')} ${noun}${count === 1 ? '' : 's'}`;
}

/** Text cut to `limit` UTF-16 units, without splitting a surrogate pair. */
export function cutText(text, limit) {
  if (text.length <= limit) return text;
  const unit = text.charCodeAt(limit - 1);
  return text.slice(0, unit >= 0xd800 && unit <= 0xdbff ? limit - 1 : limit);
}

/**
 * A JWT payload's lines, each with the note for the time claim on it, if any: the claim's date
 * and how far from now. Only the payload's own top-level claims, as `JSON.stringify(…, null, 2)`
 * indents them.
 */
export function payloadLines(payloadText, claims) {
  return payloadText.split('\n').map((line) => {
    const name = /^ {2}"([^"]+)": /.exec(line)?.[1];
    return { line, claim: claims.find((claim) => claim.name === name) ?? null };
  });
}

// MARK: - Rendering

/** An element with a class and text, in the container's document. */
function element(container, tag, className, text) {
  const node = container.ownerDocument.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Read-only text, in a text area so ⌘A selects only it. `fill` makes it fill the container. */
function textArea(container, text, fill) {
  const area = element(container, 'textarea', fill ? 'output-text fill' : 'output-text');
  area.readOnly = true;
  area.spellcheck = false;
  area.setAttribute('aria-label', 'Output');
  area.value = text;
  if (!fill) area.rows = Math.min(Math.max(text.split('\n').length, 1), 6);
  return area;
}

export function renderText(container, text) {
  container.replaceChildren(textArea(container, text, true));
}

/**
 * Binary data: the image if it's one, its size, Save… (a `download` link to the blob, which
 * Brink turns into a save panel) and the hex dump of the first 4 KB.
 */
export function renderBinary(container, { bytes, url }) {
  const children = [];
  const header = element(container, 'div', 'binary-head');
  header.append(element(container, 'span', 'dim', `Binary data, ${formatSize(bytes.length)}`));
  const save = element(container, 'a', 'button', 'Save…');
  save.href = url;
  save.download = saveName(bytes);
  header.append(save);
  children.push(header);
  if (imageType(bytes)) {
    const image = element(container, 'img', 'preview');
    image.src = url;
    image.alt = 'Preview of the decoded image';
    children.push(image);
  }
  const dump = element(container, 'pre', 'dump', hexDump(bytes));
  dump.tabIndex = 0;
  dump.setAttribute('aria-label', 'Hex dump');
  children.push(dump);
  if (bytes.length > DUMP_LIMIT) children.push(element(container, 'p', 'dim', `Showing the first ${formatSize(DUMP_LIMIT)}.`));
  container.replaceChildren(...children);
}

/** One of a JWT's parts: its name, Copy, and its text. */
function jwtPart(container, title, text, copy) {
  const section = element(container, 'section', 'jwt-part');
  const head = element(container, 'div', 'part-head');
  head.append(element(container, 'h2', '', title));
  const button = element(container, 'button', 'small', 'Copy');
  button.type = 'button';
  button.setAttribute('aria-label', `Copy the ${title.toLowerCase()}`);
  button.addEventListener('click', () => copy(text, button));
  head.append(button);
  section.append(head);
  return section;
}

/** A JWT: header and payload as JSON, each with Copy; the payload's time claims noted; the signature as it is. */
export function renderJwt(container, data, copy) {
  const parts = [];
  const header = jwtPart(container, 'Header', data.headerText, copy);
  header.append(element(container, 'pre', 'json', data.headerText));
  parts.push(header);
  if (!data.encrypted) {
    const payload = jwtPart(container, 'Payload', data.payloadText, copy);
    const pre = element(container, 'pre', 'json');
    for (const { line, claim } of payloadLines(data.payloadText, data.claims)) {
      pre.append(line);
      if (claim) {
        const note = element(container, 'span', 'claim-note');
        note.append(`  ${claim.date} · `);
        if (claim.prefix) note.append(element(container, claim.expired ? 'strong' : 'span', '', claim.prefix), ' ');
        note.append(claim.relative);
        pre.append(note);
      }
      pre.append('\n');
    }
    payload.append(pre);
    parts.push(payload);
    const signature = jwtPart(container, 'Signature', data.signature, copy);
    signature.append(element(container, 'pre', 'json', data.signature === '' ? '(none)' : data.signature));
    signature.append(element(container, 'p', 'dim', 'Not verified: Toolbox only decodes.'));
    parts.push(signature);
  }
  container.replaceChildren(...parts);
}

/** A table with a header row, its cells' text from `rows`. */
function table(container, headings, rows, cellClass = () => '') {
  const node = element(container, 'table', 'data');
  const head = element(container, 'tr');
  for (const heading of headings) {
    const cell = element(container, 'th', '', heading);
    cell.scope = 'col';
    head.append(cell);
  }
  const thead = element(container, 'thead');
  thead.append(head);
  const tbody = element(container, 'tbody');
  rows.forEach((row, index) => {
    const tr = element(container, 'tr');
    row.forEach((text, column) => tr.append(element(container, 'td', cellClass(index, column), text)));
    tbody.append(tr);
  });
  node.append(thead, tbody);
  return node;
}

/** The Unicode tool's output with its breakdown, a row per character. */
export function renderUnicode(container, data) {
  const rows = data.rows.map((row) => [row.character, row.codePoint, row.utf8, row.utf16]);
  const children = [textArea(container, data.text, false)];
  if (rows.length > 0) {
    children.push(table(container, ['Character', 'Code point', 'UTF-8', 'UTF-16'], rows, (index, column) => {
      if (column !== 0) return 'mono';
      return data.rows[index].invisible ? 'mono dim' : 'character';
    }));
  }
  if (data.rows.length < data.characters) {
    children.push(element(container, 'p', 'dim', `Showing the first ${data.rows.length} of ${plural(data.characters, 'character')}.`));
  }
  container.replaceChildren(...children);
}

/** The URL tool's decoded text, with its query string's keys and values. */
export function renderQuery(container, data) {
  container.replaceChildren(
    textArea(container, data.text, false),
    table(container, ['Key', 'Value'], data.parameters, () => 'mono'),
  );
}
