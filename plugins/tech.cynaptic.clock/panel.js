/**
 * The clock's settings panel: the gear's popover, with the clock's name, its look (digital or
 * analog; 12- or 24-hour for digital, AM/PM for analog; seconds; its zone shown or not) and its
 * time zone, picked by city from a list searched by typing. The list is a combobox: focus stays
 * in the search field, the arrow keys move through the cities, and Return picks one. The popover
 * closes on Escape and on a click outside, as a menu does.
 */
import { formatOffset, zoneOffset } from './clock.js';
import { cleanName } from './state.js';
import { cityName, searchZones, zoneChoices } from './zones.js';

const $ = (id) => document.getElementById(id);
const HOUR = 60 * 60 * 1000;
/** How far Page Up and Page Down move in the list. */
const PAGE = 8;

/** The list's first choice: whichever zone the Mac is in. */
const MAC_CHOICE = Object.freeze({ zone: null, name: 'This Mac', nameKey: 'this mac', otherKey: 'local system' });

/**
 * Sets up the panel. `current()` returns `{ settings, macZone, twelveHour, amPm, showZone,
 * tabName }` as they are now: the settings, the Mac's zone, what the settings that follow the Mac
 * come to, and the tab's name (the name field's placeholder). `change(changes)` is called with
 * the settings the user changed (`{ zone: 'Asia/Tokyo' }`). Returns `{ refresh }`, for when
 * something the panel shows changed elsewhere.
 */
export function setUpPanel({ current, change }) {
  const panel = $('settings');
  const gear = $('gear');
  const search = $('zone-search');
  const list = $('zone-list');

  /** Every zone, made when the panel first opens. */
  let choices = null;
  /** Each zone's offset in minutes, and the hour they were worked out in (they change with DST). */
  const offsets = new Map();
  let offsetsHour = null;
  /** The choices the list shows, and which one the arrow keys have reached (-1 for none). */
  let shown = [];
  let active = -1;

  // MARK: - Opening and closing

  // Filled in before it shows; `toggle` comes a moment after, when someone quick may already be typing.
  panel.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    search.value = '';
    showLook();
    showZones();
  });

  panel.addEventListener('toggle', (event) => {
    const open = event.newState === 'open';
    gear.setAttribute('aria-expanded', String(open));
    if (open) {
      revealChosen();
      if (!panel.contains(document.activeElement)) panel.querySelector('input[name="look"]:checked')?.focus();
    } else if (panel.contains(document.activeElement) || document.activeElement === document.body) {
      gear.focus();
    }
  });

  // MARK: - The name and the look

  // The name shows on the clock as it's typed. It doesn't rename the tab.
  $('name').addEventListener('input', () => change({ name: cleanName($('name').value) }));

  for (const radio of panel.querySelectorAll('input[name="look"]')) {
    radio.addEventListener('change', () => {
      change({ look: radio.value });
      showLook(); // Hours for digital, AM/PM for analog.
    });
  }
  for (const radio of panel.querySelectorAll('input[name="hours"]')) {
    radio.addEventListener('change', () => change({ hours: Number(radio.value) }));
  }
  $('am-pm').addEventListener('change', () => change({ amPm: $('am-pm').checked }));
  $('seconds').addEventListener('change', () => change({ seconds: $('seconds').checked }));
  $('show-zone').addEventListener('change', () => change({ showZone: $('show-zone').checked }));

  function showLook() {
    const { settings, twelveHour, amPm, showZone, tabName } = current();
    // Not while it's being typed in, which would undo the spaces typed so far.
    if (document.activeElement !== $('name')) $('name').value = settings.name;
    $('name').placeholder = tabName;
    for (const radio of panel.querySelectorAll('input[name="look"]')) radio.checked = radio.value === settings.look;
    for (const radio of panel.querySelectorAll('input[name="hours"]')) radio.checked = radio.value === (twelveHour ? '12' : '24');
    $('hours-choice').hidden = settings.look !== 'digital';
    $('am-pm-choice').hidden = settings.look !== 'analog';
    $('am-pm').checked = amPm;
    $('seconds').checked = settings.seconds;
    $('show-zone').checked = showZone;
  }

  // MARK: - The time zone

  /** A zone's offset now, as "GMT+9". The offsets are worked out once an hour, at most. */
  function offsetText(zone) {
    const hour = Math.floor(Date.now() / HOUR);
    if (hour !== offsetsHour) {
      offsets.clear();
      offsetsHour = hour;
    }
    if (!offsets.has(zone)) offsets.set(zone, zoneOffset(new Date(), zone));
    return formatOffset(offsets.get(zone));
  }

  function showZones() {
    choices ??= zoneChoices();
    const { settings, macZone } = current();
    shown = searchZones([MAC_CHOICE, ...choices], search.value);
    active = search.value.trim() === '' || shown.length === 0 ? -1 : 0;

    const rows = shown.map((choice, index) => {
      const row = document.createElement('li');
      row.id = `zone-${index}`;
      row.setAttribute('role', 'option');
      row.dataset.index = String(index);
      const chosen = choice.zone === settings.zone;

      const mark = document.createElement('span');
      mark.className = 'mark';
      mark.setAttribute('aria-hidden', 'true');
      mark.textContent = chosen ? '✓' : '';
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = choice.zone === null ? `This Mac (${cityName(macZone)})` : choice.name;
      const detail = document.createElement('span');
      detail.className = 'detail';
      detail.textContent = offsetText(choice.zone ?? macZone);
      row.append(mark, name, detail);
      if (chosen) {
        const note = document.createElement('span');
        note.className = 'visually-hidden';
        note.textContent = ', current';
        row.append(note);
      }
      return row;
    });
    if (rows.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'empty';
      empty.setAttribute('role', 'option');
      empty.setAttribute('aria-disabled', 'true');
      empty.textContent = 'No cities match';
      rows.push(empty);
    }
    list.replaceChildren(...rows);
    showActive();
  }

  /** Marks the active choice, for the eye and for screen readers, and scrolls it into view. */
  function showActive() {
    for (const row of list.querySelectorAll('[aria-selected]')) {
      row.removeAttribute('aria-selected');
      row.classList.remove('active');
    }
    const row = active >= 0 ? $(`zone-${active}`) : null;
    if (!row) {
      search.removeAttribute('aria-activedescendant');
      return;
    }
    row.setAttribute('aria-selected', 'true');
    row.classList.add('active');
    search.setAttribute('aria-activedescendant', row.id);
    scrollToRow(row, 'nearest');
  }

  /** Scrolls the list (and only the list) to a row. */
  function scrollToRow(row, where) {
    const top = row.offsetTop;
    const bottom = top + row.offsetHeight;
    if (where === 'center') list.scrollTop = top - (list.clientHeight - row.offsetHeight) / 2;
    else if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }

  /** Scrolls the list to the zone the tab shows. */
  function revealChosen() {
    const index = shown.findIndex((choice) => choice.zone === current().settings.zone);
    if (index >= 0) scrollToRow($(`zone-${index}`), 'center');
  }

  function choose(index) {
    const choice = shown[index];
    if (!choice) return;
    change({ zone: choice.zone });
    panel.hidePopover();
  }

  search.addEventListener('input', showZones);

  search.addEventListener('keydown', (event) => {
    const last = shown.length - 1;
    const moves = {
      ArrowDown: Math.min(active + 1, last),
      ArrowUp: Math.max(active - 1, 0),
      PageDown: Math.min(active + PAGE, last),
      PageUp: Math.max(active - PAGE, 0),
    };
    if (event.key in moves && last >= 0) {
      event.preventDefault();
      active = moves[event.key];
      showActive();
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      choose(active);
    }
  });

  list.addEventListener('click', (event) => {
    const row = event.target instanceof Element ? event.target.closest('li[data-index]') : null;
    if (row) choose(Number(row.dataset.index));
  });

  // MARK: - Refreshing

  /** Shows the settings as they are now, if the panel is open. */
  function refresh() {
    if (!panel.matches(':popover-open')) return;
    showLook();
    showZones();
  }

  return { refresh };
}
