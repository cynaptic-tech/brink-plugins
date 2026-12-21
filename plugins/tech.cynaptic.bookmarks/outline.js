/**
 * The outline of bookmarks: rows as an ARIA tree, each a `treeitem` with its level, its place
 * among its folder's entries and, for a folder, whether it's expanded. The focus stays on the
 * tree, with the selected row as its active descendant, and the keys work as in a Mac outline:
 * ↑ and ↓ move, → opens a folder or goes into it, ← closes one or goes to its folder, Return or
 * Space opens, ⌫ deletes, ⌥⌘ (Alt on Windows) and an arrow moves the row. A click opens a bookmark, or opens or
 * closes a folder. Rows are kept between renders, so favicons don't load again.
 *
 * What the keys and clicks do is the page's (main.js); this draws the rows and turns input into
 * `actions`.
 */
import { displayAddress, faviconURL, iconKind } from './address.js';
import { moveKeys } from './keys.js';

/** Favicons that didn't load, so a row drawn again shows its generic icon straight away. */
const failedIcons = new Set();
/** How far Page Up and Page Down move. */
const PAGE = 10;
const ICON_GLYPHS = { web: 'globe-glyph', mail: 'envelope-glyph', link: 'link-glyph' };

/**
 * Sets up the outline in `element` (the `role="tree"` element). `actions` are called with entry
 * IDs: `select(id)`, `activate(id)`, `setOpen(id, open)`, `remove(id)`, `move(how, id)` (how is
 * "up", "down", "out" or "in"), `menu(id, x, y)`, `commitEdit(id, field, value, { leaving })`
 * (false keeps the field open), `cancelEdit()`, `toSearch()` (the focus should go to the search
 * field, as ↑ from the first result or typing does).
 */
export function createOutline(element, actions) {
  /** The rows shown (`tree.rows()` or search results, each `{ id, entry, folder, depth, … }`). */
  let rows = [];
  let searching = false;
  let editing = null;
  let selected = null;
  /** Each row's element by entry ID, and what each element was last drawn with. */
  const elements = new Map();
  const drawn = new WeakMap();

  // MARK: - Drawing

  /**
   * Shows `newRows`, with `selected` (an ID or null), `editing` (`{ id, field }` or null, field
   * "title" or "url") and whether they're search results (`searching`).
   */
  function render(newRows, state) {
    rows = newRows;
    searching = state.searching;
    editing = state.editing;
    const seen = new Set();
    const list = rows.map((row, index) => {
      seen.add(row.id);
      let rowElement = elements.get(row.id);
      if (!rowElement) {
        rowElement = document.createElement('div');
        rowElement.className = 'row';
        rowElement.id = `row-${row.id}`;
        rowElement.dataset.id = row.id;
        rowElement.setAttribute('role', 'treeitem');
        rowElement.setAttribute('aria-selected', 'false');
        elements.set(row.id, rowElement);
      }
      draw(rowElement, row, index);
      return rowElement;
    });
    for (const id of [...elements.keys()]) if (!seen.has(id)) elements.delete(id);
    const current = element.children;
    if (current.length !== list.length || list.some((rowElement, index) => current[index] !== rowElement)) {
      element.replaceChildren(...list);
    }
    select(state.selected);
    const field = editing ? elements.get(editing.id)?.querySelector('.editor') : null;
    if (field && document.activeElement !== field) {
      field.focus();
      field.select();
    }
  }

  /** Draws a row, unless it's drawn already as it is. */
  function draw(rowElement, row, index) {
    const editingThis = editing !== null && editing.id === row.id ? editing.field : '';
    const key = [row.entry, row.depth, row.open, row.empty, row.size, row.index, index, searching, (row.path ?? []).join('/'), editingThis];
    const last = drawn.get(rowElement);
    if (last && last.length === key.length && last.every((value, i) => value === key[i])) return;
    drawn.set(rowElement, key);

    const { entry } = row;
    rowElement.classList.toggle('folder', row.folder);
    rowElement.style.setProperty('--depth', String(row.depth));
    rowElement.setAttribute('aria-level', String(row.depth + 1));
    rowElement.setAttribute('aria-setsize', String(searching ? rows.length : row.size));
    rowElement.setAttribute('aria-posinset', String((searching ? index : row.index) + 1));
    if (row.folder) rowElement.setAttribute('aria-expanded', String(row.open));
    else rowElement.removeAttribute('aria-expanded');
    rowElement.draggable = editingThis === '';
    if (row.folder) rowElement.removeAttribute('title');
    else rowElement.title = entry.url;

    // A field being typed in stays as it is, whatever else changed.
    const field = rowElement.querySelector('.editor');
    if (editingThis !== '' && field && field.dataset.field === editingThis) return;

    const disclosure = span('disclosure');
    if (row.folder) disclosure.append(span('glyph chevron-glyph'));
    let label;
    if (editingThis !== '') {
      label = editor(row, editingThis);
    } else {
      label = span('title');
      label.textContent = entry.title || (row.folder ? 'Untitled Folder' : displayAddress(entry.url));
      label.classList.toggle('placeholder', row.folder && !entry.title);
    }
    const parts = [disclosure, icon(rowElement, row), label];
    if (searching && row.path?.length > 0) {
      const path = span('path');
      const between = span('visually-hidden');
      between.textContent = ', in ';
      path.append(between, row.path.map((title) => title || 'Untitled Folder').join(' › '));
      parts.push(path);
    }
    rowElement.replaceChildren(...parts);
  }

  /** A row's icon: a folder, or the site's favicon with a generic icon if it has none. The same one is kept for the same address. */
  function icon(rowElement, row) {
    const old = rowElement.querySelector('.icon');
    const url = row.folder ? 'folder' : row.entry.url;
    if (old && old.dataset.url === url) return old;
    const box = span('icon');
    box.setAttribute('aria-hidden', 'true');
    box.dataset.url = url;
    const favicon = row.folder ? null : faviconURL(url);
    if (row.folder) {
      box.append(span('glyph folder-glyph'));
    } else if (favicon === null || failedIcons.has(favicon)) {
      box.append(span(`glyph ${ICON_GLYPHS[iconKind(url)]}`));
    } else {
      const image = document.createElement('img');
      image.alt = '';
      image.decoding = 'async';
      image.loading = 'lazy';
      image.referrerPolicy = 'no-referrer';
      image.draggable = false;
      image.addEventListener('error', () => {
        failedIcons.add(favicon);
        image.replaceWith(span(`glyph ${ICON_GLYPHS[iconKind(url)]}`));
      });
      image.src = favicon;
      box.append(image);
    }
    return box;
  }

  /** The field for renaming a row or changing its address. Return keeps it, Escape doesn't. */
  function editor(row, field) {
    const input = document.createElement('input');
    input.className = 'editor';
    input.type = 'text';
    input.dataset.field = field;
    input.value = field === 'url' ? row.entry.url : row.entry.title;
    input.placeholder = field === 'url' ? 'https://' : displayAddress(row.entry.url ?? '');
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.setAttribute('aria-label', field === 'url' ? 'Address' : 'Name');
    let done = false;
    const finish = (keep, leaving) => {
      if (done) return;
      done = true;
      if (keep) {
        if (actions.commitEdit(row.id, field, input.value, { leaving }) === false) done = false;
      } else {
        actions.cancelEdit();
      }
    };
    input.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') {
        event.preventDefault();
        finish(true, false);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        finish(false, false);
      }
    });
    input.addEventListener('blur', () => finish(true, true));
    for (const name of ['click', 'dblclick', 'mousedown', 'contextmenu']) input.addEventListener(name, (event) => event.stopPropagation());
    return input;
  }

  function span(className) {
    const element = document.createElement('span');
    element.className = className;
    return element;
  }

  // MARK: - The selection

  /** Marks the selected row, for the eye and for screen readers. */
  function select(id) {
    selected = id !== null && elements.has(id) ? id : null;
    const rowElement = selected ? elements.get(selected) : null;
    for (const stale of element.querySelectorAll('.row.selected')) {
      if (stale !== rowElement) {
        stale.classList.remove('selected');
        stale.setAttribute('aria-selected', 'false');
      }
    }
    if (rowElement) {
      rowElement.classList.add('selected');
      rowElement.setAttribute('aria-selected', 'true');
      element.setAttribute('aria-activedescendant', rowElement.id);
    } else {
      element.removeAttribute('aria-activedescendant');
    }
  }

  /** Scrolls a row into view. */
  function reveal(id) {
    elements.get(id)?.scrollIntoView({ block: 'nearest' });
  }

  /** Selects the row at `index` (kept within the rows) and scrolls to it. */
  function go(index) {
    if (rows.length === 0) return;
    const row = rows[Math.max(0, Math.min(index, rows.length - 1))];
    actions.select(row.id);
    reveal(row.id);
  }

  // MARK: - Keys

  element.addEventListener('keydown', (event) => {
    if (event.target !== element) return; // A field in a row handles its own keys.
    const index = rows.findIndex((row) => row.id === selected);
    const row = index >= 0 ? rows[index] : null;

    const moves = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'out', ArrowRight: 'in' };
    if (moveKeys(event) && event.key in moves) {
      event.preventDefault();
      if (row && !searching) actions.move(moves[event.key], row.id);
      return;
    }
    if ((event.shiftKey && event.key === 'F10') || event.key === 'ContextMenu' || (event.ctrlKey && event.key === 'Enter')) {
      event.preventDefault();
      showMenuAt(row);
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey) return; // The page's shortcuts (main.js).

    switch (event.key) {
      case 'ArrowDown':
        go(index + 1);
        break;
      case 'ArrowUp':
        if (searching && index <= 0) actions.toSearch();
        else go(index < 0 ? rows.length - 1 : index - 1);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(rows.length - 1);
        break;
      case 'PageDown':
        go(index + PAGE);
        break;
      case 'PageUp':
        go(Math.max(index, 0) - PAGE);
        break;
      case 'ArrowRight':
        if (row?.folder && !searching) {
          if (!row.open) actions.setOpen(row.id, true);
          else if (!row.empty) go(index + 1);
        }
        break;
      case 'ArrowLeft':
        if (row && !searching) {
          if (row.folder && row.open) actions.setOpen(row.id, false);
          else if (row.depth > 0) {
            actions.select(row.parent);
            reveal(row.parent);
          }
        }
        break;
      case 'Enter':
      case ' ':
        if (row) actions.activate(row.id);
        break;
      case 'Backspace':
      case 'Delete':
        if (row) actions.remove(row.id);
        break;
      default:
        // Typing searches: the field takes the focus, and the key lands in it.
        if (event.key.length === 1 && event.key !== ' ') actions.toSearch();
        return;
    }
    event.preventDefault();
  });

  /** The context menu for a row (or for the outline, with none), by the row when it's from the keyboard. */
  function showMenuAt(row) {
    const box = (row ? elements.get(row.id) : element).getBoundingClientRect();
    actions.menu(row?.id ?? null, box.left + 24, Math.min(box.bottom, innerHeight - 8));
  }

  // MARK: - The pointer

  /** The row an event happened in, as `{ row, element }`, or null. */
  function rowAt(target) {
    const rowElement = target instanceof Element ? target.closest('.row') : null;
    if (!rowElement || !element.contains(rowElement)) return null;
    const row = rows.find((each) => each.id === rowElement.dataset.id);
    return row ? { row, element: rowElement } : null;
  }

  // Selecting on the press, as a Mac list does; opening on the click.
  element.addEventListener('mousedown', (event) => {
    const hit = rowAt(event.target);
    if (hit && (event.button === 0 || event.button === 2)) actions.select(hit.row.id);
  });

  element.addEventListener('click', (event) => {
    // The second click of a double click would open it again.
    if (event.button !== 0 || event.ctrlKey || event.detail > 1) return;
    const hit = rowAt(event.target);
    if (!hit) return;
    if (hit.row.folder && event.target.closest('.disclosure')) actions.setOpen(hit.row.id, !hit.row.open);
    else actions.activate(hit.row.id);
  });

  element.addEventListener('contextmenu', (event) => {
    const hit = rowAt(event.target);
    // From the keyboard (VoiceOver's VO-Shift-M), the event comes to the tree itself, at no point.
    const fromKeyboard = !hit && event.target === element && event.clientX === 0 && event.clientY === 0;
    if (!hit && !fromKeyboard) return; // Beside the rows: the outline's own menu (main.js).
    event.preventDefault();
    event.stopPropagation();
    if (fromKeyboard) {
      showMenuAt(rows.find((row) => row.id === selected) ?? null);
      return;
    }
    actions.select(hit.row.id);
    actions.menu(hit.row.id, event.clientX, event.clientY);
  });

  // MARK: - For dragging

  /**
   * Where a point is over the rows: `{ row, fraction }`, the index of the row at `clientY` and
   * how far down it, from 0 to 1, or row -1 below the last. Rows are all one height.
   */
  function positionAt(clientY) {
    const first = element.firstElementChild;
    if (!first || rows.length === 0) return { row: -1, fraction: 0 };
    const height = first.offsetHeight;
    const offset = clientY - first.getBoundingClientRect().top;
    if (offset < 0) return { row: 0, fraction: 0 };
    const row = Math.floor(offset / height);
    if (row >= rows.length) return { row: -1, fraction: 0 };
    return { row, fraction: (offset - row * height) / height };
  }

  return {
    render,
    select,
    reveal,
    positionAt,
    rows: () => rows,
    rowElement: (id) => elements.get(id) ?? null,
  };
}
