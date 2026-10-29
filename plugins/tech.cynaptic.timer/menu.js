/**
 * A context menu in a popover, as the bookmarks plugin has (its menu.js, without shortcuts). It
 * works as a Mac menu does from the keyboard: ↑ and ↓ move through its items, Return or Space
 * picks one, Escape (or a click outside) closes it, and the focus goes back where it was.
 *
 * The popover is a manual one, closed here: a context menu opens while the right button is still
 * down, and a popover's own light dismiss would close it again when the button comes up.
 */

/**
 * Sets up the menu in `element` (a `popover` with `role="menu"`). Returns `{ show }`: `show(items,
 * { x, y })` shows `items` at a point, kept inside the window. Each item is `{ label, action }`,
 * or "-" for a separator.
 */
export function createMenu(element) {
  let returnFocus = null;

  const isOpen = () => element.matches(':popover-open');

  function show(items, { x = 0, y = 0 } = {}) {
    if (isOpen()) element.hidePopover();
    // Opened again from the menu itself (a right-click in another place): the focus still goes back where it first was.
    if (!element.contains(document.activeElement)) returnFocus = document.activeElement;
    element.replaceChildren(...items.map(build));
    element.showPopover();
    element.style.left = `${Math.max(8, Math.min(x, innerWidth - element.offsetWidth - 8))}px`;
    element.style.top = `${Math.max(8, Math.min(y, innerHeight - element.offsetHeight - 8))}px`;
    menuItems()[0]?.focus();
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
    button.textContent = item.label;
    button.addEventListener('click', () => {
      element.hidePopover();
      item.action();
    });
    // The pointer highlights the item under it, as a menu does.
    button.addEventListener('pointermove', () => {
      if (document.activeElement !== button) button.focus();
    });
    return button;
  }

  function menuItems() {
    return [...element.querySelectorAll('[role="menuitem"]')];
  }

  element.addEventListener('keydown', (event) => {
    const items = menuItems();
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
    if (isOpen() && !element.contains(event.target)) element.hidePopover();
  }, true);
  window.addEventListener('blur', () => {
    if (isOpen()) element.hidePopover();
  });

  element.addEventListener('toggle', (event) => {
    if (event.newState !== 'closed') return;
    // Back where the focus was, unless a click outside or the item picked put it somewhere else.
    if (element.contains(document.activeElement) || document.activeElement === document.body) returnFocus?.focus();
  });

  return { show };
}

/** Whether a key press asks for the context menu: the Menu key, Shift-F10 or Control-Return. */
export function isMenuKey(event) {
  return event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10') || (event.ctrlKey && event.key === 'Enter');
}
