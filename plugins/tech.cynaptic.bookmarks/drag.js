/**
 * Dragging, with the web's drag and drop events, which Brink's web view connects to the Mac's:
 * - a bookmark or folder dragged within the outline moves there (drop.js says where);
 * - a link dragged in from a browser (its address bar's icon, or a link in a page) or another
 *   app is bookmarked where it's dropped, as is a list of them;
 * - a bookmark dragged out carries its address, as a link does, so other apps take it;
 * - a bookmark or folder dragged to another Bookmarks tab is copied into that tab's set;
 * - a bookmarks file dragged in from the Finder is imported.
 */
import { addressesIn } from './address.js';
import { dropTarget } from './drop.js';
import { escapeAttribute, escapeHTML } from './html.js';
import { ROOT, isFolder } from './tree.js';

/** The drag data of entries dragged from a Bookmarks tab: `{ set, id, nodes }`. */
const ENTRY_TYPE = 'application/x-tech.cynaptic.bookmarks+json';
/** How long the pointer rests on a closed folder, dragging, before it opens. */
const OPEN_DELAY = 700;
/** How near the outline's top or bottom the pointer scrolls it, dragging. */
const SCROLL_EDGE = 28;

/**
 * Sets up dragging in the outline. `scroller` is the outline's scrolling box, `treeElement` its
 * tree, `line` the drop line, `outline` what createOutline returned. `current()` returns `{ tree,
 * set, searching }` as they are now. `actions`: `move(id, { parent, index })`, `addAddresses(urls,
 * { parent, index })`, `addNodes(nodes, { parent, index })`, `importFile(file)`, `setOpen(id,
 * open)`, `notify(text)`.
 */
export function setUpDragging({ scroller, treeElement, line, outline, current, actions }) {
  /** The ID of the entry being dragged from this tab, or null. */
  let dragged = null;
  /** Where a drop would land now (drop.js), or null. */
  let target = null;
  let openTimer = null;
  let openingFolder = null;

  // MARK: - Dragging from the outline

  treeElement.addEventListener('dragstart', (event) => {
    const rowElement = event.target instanceof Element ? event.target.closest('.row') : null;
    const { tree, set } = current();
    const entry = rowElement ? tree.get(rowElement.dataset.id) : null;
    if (!entry) return;
    dragged = entry.id;
    const data = event.dataTransfer;
    const nodes = isFolder(entry)
      ? [{ title: entry.title, added: entry.added ?? null, children: tree.toNodes(entry.id) }]
      : [{ title: entry.title, url: entry.url, added: entry.added ?? null }];
    data.setData(ENTRY_TYPE, JSON.stringify({ set, id: entry.id, nodes }));
    if (!isFolder(entry)) {
      // As a link: other apps, and browsers, take the address.
      data.setData('text/uri-list', entry.url);
      data.setData('text/plain', entry.url);
      data.setData('text/html', `<a href="${escapeAttribute(entry.url)}">${escapeHTML(entry.title || entry.url)}</a>`);
    }
    data.effectAllowed = 'copyMove';
    rowElement.classList.add('dragging');
  });

  treeElement.addEventListener('dragend', () => {
    dragged = null;
    for (const rowElement of treeElement.querySelectorAll('.row.dragging')) rowElement.classList.remove('dragging');
    clear();
  });

  // MARK: - Dragging over the outline

  /** What a drag holds that the outline takes: "entries", "links", "files" or null. */
  function kind(data) {
    const types = [...data.types];
    if (types.includes(ENTRY_TYPE)) return 'entries';
    if (types.includes('text/uri-list') || types.includes('text/plain')) return 'links';
    if (types.includes('Files')) return 'files';
    return null;
  }

  scroller.addEventListener('dragover', (event) => {
    const what = kind(event.dataTransfer);
    if (what === null) return;
    event.preventDefault();
    const { tree, searching } = current();
    if (searching) {
      // Search results are flat, with no places between them: what comes in goes at the end.
      target = dragged === null ? { parent: ROOT, index: tree.children(ROOT).length } : null;
      show(null);
    } else {
      target = dropTarget(tree, outline.rows(), outline.positionAt(event.clientY), dragged);
      show(target);
    }
    event.dataTransfer.dropEffect = target === null ? 'none' : dragged !== null ? 'move' : 'copy';
    scrollNearEdge(event.clientY);
    openWhenResting(target && target.into !== undefined ? outline.rows()[target.into] : null);
  });

  scroller.addEventListener('dragleave', (event) => {
    if (!scroller.contains(event.relatedTarget)) clear();
  });

  scroller.addEventListener('drop', (event) => {
    event.preventDefault();
    const place = target;
    clear();
    if (place === null) return;
    const data = event.dataTransfer;
    const { tree, set } = current();

    const payload = readPayload(data.getData(ENTRY_TYPE));
    if (payload !== null) {
      // From this tab (or another tab of this set): a move. From another set: a copy.
      if (dragged !== null || (payload.set === set && tree.has(payload.id))) actions.move(payload.id, place);
      else actions.addNodes(payload.nodes, place);
      return;
    }
    const addresses = addressesIn(data.getData('text/uri-list'));
    const links = addresses.length > 0 ? addresses : addressesIn(data.getData('text/plain'));
    if (links.length > 0) {
      actions.addAddresses(links, place);
      return;
    }
    const file = [...(data.files ?? [])].find((each) => /\.html?$/i.test(each.name));
    if (file) actions.importFile(file);
    else actions.notify('Only links and bookmarks files can be dropped here.');
  });

  /** The drag data of entries from a Bookmarks tab, checked, or null. */
  function readPayload(json) {
    if (!json) return null;
    try {
      const payload = JSON.parse(json);
      if (typeof payload?.id === 'string' && Array.isArray(payload.nodes)) return payload;
    } catch {
      // Not ours after all.
    }
    return null;
  }

  // MARK: - Showing where it lands

  function show(place) {
    for (const rowElement of treeElement.querySelectorAll('.row.drop-into')) rowElement.classList.remove('drop-into');
    if (place?.into !== undefined) {
      outline.rowElement(outline.rows()[place.into].id)?.classList.add('drop-into');
    }
    const rowElement = place?.line ? outline.rowElement(outline.rows()[place.line.row].id) : null;
    if (!rowElement) {
      line.hidden = true;
      return;
    }
    const indent = parseFloat(getComputedStyle(treeElement).getPropertyValue('--indent')) || 16;
    // Past the disclosure triangle, at the depth it lands at.
    const left = rowElement.offsetLeft + 2 + place.line.depth * indent + 20;
    line.style.left = `${left}px`;
    line.style.width = `${Math.max(rowElement.offsetLeft + rowElement.offsetWidth - left - 4, 20)}px`;
    line.style.top = `${rowElement.offsetTop + (place.line.edge === 'bottom' ? rowElement.offsetHeight : 0)}px`;
    line.hidden = false;
  }

  function clear() {
    target = null;
    show(null);
    openWhenResting(null);
  }

  function scrollNearEdge(clientY) {
    const box = scroller.getBoundingClientRect();
    if (clientY < box.top + SCROLL_EDGE) scroller.scrollTop -= 8;
    else if (clientY > box.bottom - SCROLL_EDGE) scroller.scrollTop += 8;
  }

  /** Opens a closed folder the pointer rests on, so things can go deeper. */
  function openWhenResting(row) {
    const id = row && row.folder && !row.open ? row.id : null;
    if (id === openingFolder) return;
    clearTimeout(openTimer);
    openingFolder = id;
    if (id !== null) {
      openTimer = setTimeout(() => {
        openingFolder = null;
        actions.setOpen(id, true);
      }, OPEN_DELAY);
    }
  }
}
