/**
 * Renaming in place: a field where a name was (a timer's, a lap's), as Finder renames. Return or
 * leaving the field keeps what's typed; Escape puts the name back. An empty name goes back to what
 * the thing is called without one ("5 min timer", "Lap 3"), which the field shows as its
 * placeholder.
 */
import { NAME_LIMIT } from './countdown.js';

/**
 * Puts a field in place of `element` (the name, which is hidden meanwhile), holding `value`, and
 * focuses it. `placeholder` is the name without one, `label` the field's name for screen readers,
 * and `keep(text)` is called with what was typed when it's kept. Returns the field.
 */
export function renameInPlace(element, { value, placeholder, label, keep }) {
  const field = document.createElement('input');
  field.type = 'text';
  field.className = 'field rename-field';
  field.value = value;
  field.placeholder = placeholder;
  field.maxLength = NAME_LIMIT;
  field.spellcheck = false;
  field.autocomplete = 'off';
  field.setAttribute('aria-label', label);

  let done = false;
  const finish = (kept, refocus) => {
    if (done) return;
    done = true;
    const hadFocus = document.activeElement === field;
    field.remove();
    element.hidden = false;
    if (kept) keep(field.value);
    // From the keyboard, the focus goes back to the name (or what's now in its place).
    if (refocus && hadFocus && element.isConnected) element.focus();
  };
  field.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'Enter') {
      event.preventDefault();
      finish(true, true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      finish(false, true);
    }
  });
  field.addEventListener('blur', () => finish(true, false));
  // Clicks in the field stay in it, rather than reaching the row's own handlers.
  for (const name of ['click', 'contextmenu']) field.addEventListener(name, (event) => event.stopPropagation());

  element.hidden = true;
  element.after(field);
  field.focus();
  field.select();
  return field;
}
