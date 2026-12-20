// What Mermaid's tab knows without the page: its saved state, where a diagram is kept, its title,
// and which diagram types Brink's copy of Mermaid leaves out. No DOM, so tests run it in Node.

/** The views a tab can show: the diagram's text, the diagram, or both side by side. */
export const VIEWS = ['code', 'both', 'diagram'];

/** What a new tab shows: a small flowchart to start from. */
export const SAMPLE = `flowchart LR
  idea[An idea] --> sketch(Sketch it)
  sketch --> check{Clear?}
  check -- yes --> share[Share it]
  check -- no --> sketch
`;

/** A diagram's key in `brink.storage.synced`, so it's on every Mac. */
export function storageKey(id) {
  return `diagram/${id}`;
}

/**
 * The tab's state from `brink.tab.state`: `{ id, view }`, or null for a new tab or a state that
 * isn't one of ours. The diagram itself is in storage under its ID; the state only points to it.
 */
export function parseState(text) {
  if (typeof text !== 'string' || text === '') return null;
  let state;
  try {
    state = JSON.parse(text);
  } catch {
    return null;
  }
  if (state === null || typeof state !== 'object' || typeof state.id !== 'string' || state.id === '') return null;
  return { id: state.id, view: VIEWS.includes(state.view) ? state.view : 'both' };
}

/** The state to save: short, well under Brink's 4 KB. */
export function stateText({ id, view }) {
  return JSON.stringify({ id, view });
}

/** A stored diagram, `{ source, updated }`, from what storage gave back; null if it isn't one. */
export function readStored(value) {
  if (value === null || typeof value !== 'object' || typeof value.source !== 'string') return null;
  return { source: value.source, updated: typeof value.updated === 'number' ? value.updated : 0 };
}

/** Lines of the diagram's text before its type: blank lines, %% comments and front matter. */
function bodyLines(source) {
  const lines = source.split(/\r?\n/);
  let start = 0;
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');
    if (end > 0) start = end + 1;
  }
  return lines.slice(start).filter((line) => line.trim() !== '' && !line.trim().startsWith('%%'));
}

/**
 * The diagram's title: `title:` in its front matter (`---` lines at the top), or a `title` line
 * in its body (as pie charts, gantt charts and others have); null when it has none.
 */
export function titleOf(source) {
  const lines = source.split(/\r?\n/);
  if (lines[0]?.trim() === '---') {
    for (let index = 1; index < lines.length && lines[index].trim() !== '---'; index++) {
      const match = /^\s*title\s*:\s*(.+?)\s*$/.exec(lines[index]);
      if (match) return unquote(match[1]);
    }
  }
  for (const line of bodyLines(source).slice(0, 12)) {
    const match = /^\s*(?:pie\s+)?title\s+(.+?)\s*$/.exec(line);
    if (match) return unquote(match[1]);
  }
  return null;
}

function unquote(text) {
  const match = /^(["'])(.*)\1$/.exec(text);
  return (match ? match[2] : text).trim() || null;
}

/** The first word of the diagram's text, which names its type: `flowchart`, `sequenceDiagram`… */
export function typeWord(source) {
  const first = bodyLines(source)[0];
  return first ? first.trim().split(/[\s{:;]/)[0] : '';
}

/**
 * Diagram types Brink's copy of Mermaid leaves out to fit Brink's plugin size limit
 * (mermaid/README.md), by the word that starts them, with the name to show.
 */
const LEFT_OUT = [
  { pattern: /^C4(Context|Container|Component|Dynamic|Deployment)$/, name: 'C4' },
  { pattern: /^zenuml$/, name: 'ZenUML' },
  { pattern: /^usecase(-beta)?$/, name: 'use case' },
  { pattern: /^(json|yaml)(-beta)?$/, name: 'JSON and YAML' },
];

/** The name of the left-out type the diagram is, or null if Brink's copy can draw it. */
export function leftOutType(source) {
  const word = typeWord(source);
  return LEFT_OUT.find(({ pattern }) => pattern.test(word))?.name ?? null;
}

/** What to tell the user about a diagram type Brink's copy leaves out. */
export function leftOutMessage(name) {
  return `Brink's copy of Mermaid leaves out ${name} diagrams, to fit in a plugin.`;
}

/**
 * Mermaid's error for the error bar, in monospace: its message as it is (with the line it's about
 * and a caret under the place), without blank lines, at most 300 characters.
 */
export function errorText(error) {
  const message = String(error?.message ?? error ?? 'Mermaid couldn’t draw this.');
  const text = message.split('\n').map((line) => line.trimEnd()).filter((line) => line.trim() !== '').join('\n');
  return text.length > 300 ? `${text.slice(0, 299)}…` : text;
}

/** A file name for an export: the title (or "Diagram") with characters Finder dislikes taken out. */
export function fileName(title, extension) {
  const base = (title ?? 'Diagram').replace(/[/:\\\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Diagram';
  return `${base}.${extension}`;
}
