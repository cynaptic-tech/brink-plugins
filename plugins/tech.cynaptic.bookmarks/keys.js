/**
 * The keyboard on the computer Brink runs on: ⌘ on a Mac, Ctrl on a Windows PC. The shortcuts
 * are the same keys, only the modifier and how menus and hints write them differ.
 */

export const onMac = /Mac/.test(navigator.platform);

/** Whether the event has the command key (⌘ on a Mac, Ctrl elsewhere) and no other modifier but Shift. */
export function commandKey(event) {
  if (event.altKey) return false;
  return onMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/** Whether the event has the modifiers that move a row with an arrow: ⌥⌘ on a Mac, Alt elsewhere. */
export function moveKeys(event) {
  return onMac ? event.altKey && event.metaKey : event.altKey && !event.ctrlKey && !event.metaKey;
}

/** Shortcuts as menus and hints write them. */
export const shortcuts = onMac
  ? { newFolder: '⇧⌘N', copy: '⌘C', paste: '⌘V', undo: '⌘Z', delete: '⌫', open: '↩' }
  : { newFolder: 'Ctrl+Shift+N', copy: 'Ctrl+C', paste: 'Ctrl+V', undo: 'Ctrl+Z', delete: 'Delete', open: 'Enter' };

/** A shortcut as the menu shows it ("⇧⌘N" or "Ctrl+Shift+N") in `aria-keyshortcuts` form ("Shift+Meta+N", "Control+Shift+N"). */
export function ariaShortcut(shortcut) {
  if (shortcut.includes('+') || shortcut.length > 3) return shortcut.replace('Ctrl', 'Control');
  const names = { '⌘': 'Meta', '⇧': 'Shift', '⌥': 'Alt', '⌃': 'Control', '⌫': 'Backspace', '↩': 'Enter' };
  return [...shortcut].map((key) => names[key] ?? key).join('+');
}
