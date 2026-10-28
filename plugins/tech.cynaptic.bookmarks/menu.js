/**
 * A menu in a popover, for the context menu (at the pointer, or by the selected row from the
 * keyboard) and the toolbar's ⋯ menu. It works as a Mac menu does from the keyboard: ↑ and ↓
 * move through its items, Return or Space picks one, Escape (or a click outside) closes it, and
 * the focus goes back where it was.
 *
 * The popover is a manual one, closed here: a context menu opens while the right button is still
 * down, and a popover's own light dismiss would close it again when the button comes up.
 */

/**
 * Sets up the menu in `element` (a `popover` with `role="menu"`). Returns `{ show }`: `show(items,
 * { x, y, anchor })` shows `items` at a point, or under `anchor` (a button, whose
 * `aria-expanded` follows the menu). Each item is `{ label, shortcut, disabled, action }`, or
 * "-" for a separator.
 */
export function createMenu(element) {
  let returnFocus = null;
  let anchor = null;
  /** The anchor whose menu a press on it just closed, so the click that follows doesn't open it again. */
  let closedBy = null;

  const isOpen = () => element.matches(':popover-open');

  function show(items, { x = 0, y = 0, anchor: anchorElement = null } = {}) {
    if (anchorElement !== null && anchorElement === closedBy) {
      closedBy = null;
      return;
    }
    if (isOpen()) element.hidePopover();
    // Opened again from the menu itself (a right-click in another place): the focus still goes back where it first was.
    if (!element.contains(document.activeElement)) returnFocus = document.activeElement;
    anchor = anchorElement;
    element.replaceChildren(...items.map(build));
    element.showPopover();
    anchor?.setAttribute('aria-expanded', 'true');

    // Under the anchor, or at the point; kept inside the window.
    const at = anchor ? anchor.getBoundingClientRect() : null;
    const left = at ? at.right - element.offsetWidth : x;
    const top = at ? at.bottom + 4 : y;
    element.style.left = `${Math.max(8, Math.min(left, innerWidth - element.offsetWidth - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(top, innerHeight - element.offsetHeight - 8))}px`;
    enabledItems()[0]?.focus();
  }

  function build(item) {
    if (item === '-') {
      const separator = document.createElement('div');
      separator.setAttribute('role', 'separator');
      return separator;
    }
    const button = document.createElement('button');
    button.type = 'button';
    button.tabIndex = -1;
    button.setAttribute('role', 'menuitem');
    const label = document.createElement('span');
    label.textContent = item.label;
    button.append(label);
    if (item.shortcut) {
      const shortcut = document.createElement('span');
      shortcut.className = 'shortcut';
      shortcut.textContent = item.shortcut;
      shortcut.setAttribute('aria-hidden', 'true');
      button.append(shortcut);
      button.setAttribute('aria-keyshortcuts', keyShortcut(item.shortcut));
    }
    if (item.disabled) button.setAttribute('aria-disabled', 'true');
    button.addEventListener('click', () => {
      if (item.disabled) return;
      element.hidePopover();
      item.action();
    });
    // The pointer highlights the item under it, as a menu does.
    button.addEventListener('pointermove', () => {
      if (!item.disabled && document.activeElement !== button) button.focus();
    });
    return button;
  }

  function enabledItems() {
    return [...element.querySelectorAll('[role="menuitem"]:not([aria-disabled="true"])')];
  }

  element.addEventListener('keydown', (event) => {
    const items = enabledItems();
    const index = items.indexOf(document.activeElement);
    const moves = {
      ArrowDown: index < 0 ? 0 : (index + 1) % items.length,
      ArrowUp: index <= 0 ? items.length - 1 : index - 1,
      Home: 0,
      End: items.length - 1,
    };
    if (event.key in moves && items.length > 0) {
      event.preventDefault();
      items[moves[event.key]].focus();
    } else if (event.key === 'Tab' || event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      element.hidePopover();
    }
  });

  // A press anywhere else closes the menu, as does the window losing the focus.
  document.addEventListener('pointerdown', (event) => {
    if (!isOpen()) {
      closedBy = null;
      return;
    }
    if (element.contains(event.target)) return;
    closedBy = anchor !== null && anchor.contains(event.target) ? anchor : null;
    element.hidePopover();
  }, true);
  window.addEventListener('blur', () => {
    if (isOpen()) element.hidePopover();
  });

  element.addEventListener('toggle', (event) => {
    if (event.newState !== 'closed') return;
    anchor?.setAttribute('aria-expanded', 'false');
    // Back where the focus was, unless a click outside put it somewhere else.
    if (element.contains(document.activeElement) || document.activeElement === document.body) returnFocus?.focus();
    anchor = null;
  });

  return { show };
}

/** A shortcut as the menu shows it ("⇧⌘N") in `aria-keyshortcuts` form ("Shift+Meta+N"). */
function keyShortcut(shortcut) {
  const names = { '⌘': 'Meta', '⇧': 'Shift', '⌥': 'Alt', '⌃': 'Control', '⌫': 'Backspace', '↩': 'Enter' };
  return [...shortcut].map((key) => names[key] ?? key).join('+');
}
