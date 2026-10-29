/**
 * Timer: countdowns, a stopwatch and Pomodoro in a tab, with a sound, Brink's pop-up, or both
 * when time's up. The timers live in this page only: quitting Brink, or closing the tab (which
 * asks first while one is going), ends them. Presets and settings (Begin immediately among them)
 * are kept in synced storage, the rounds done today in local storage, and the view the tab shows
 * in its state.
 *
 * The logic is in duration.js, countdown.js, stopwatch.js, pomodoro.js, presets.js, settings.js,
 * summary.js and sounds.js; the views in countdowns-view.js, stopwatch-view.js, pomodoro-view.js
 * and settings-panel.js, with menu.js and rename.js. This module holds the timers, keeps the
 * time, and tells Brink.
 *
 * Keeping time: every timer has an end time, and what's left is worked out from `Date.now()`.
 * One one-shot timer (`alarm`) is set for the soonest end, so time's up is on time even while the
 * tab is hidden, when a page's repeating timers slow to about once a second. Another (`tick`)
 * redraws when the display next changes, and keeps the tab's title up to date. Both are checked
 * again whenever the tab shows or takes the focus.
 */
import {
  MAX_COUNTDOWNS, addMinute, cleanName, countdownLabel, createCountdown, finishDue, pauseCountdown, renameCountdown,
  restartCountdown, resumeCountdown, startCountdown,
} from './countdown.js';
import { describeDuration, durationFromUnits, nextSecondDelay, nextTenthDelay } from './duration.js';
import { setUpCountdowns } from './countdowns-view.js';
import {
  addRound, advancePomodoro, changeRound, localDay, newPomodoro, parseRoundsRecord, pausePomodoro, resetPomodoro,
  roundsToday, skipBreak, startPomodoro,
} from './pomodoro.js';
import { setUpPomodoro } from './pomodoro-view.js';
import { addPreset, parsePresets, presetDuration, removePreset } from './presets.js';
import { parseSettings, pomodoroLengths } from './settings.js';
import { setUpSettings } from './settings-panel.js';
import { createPlayer } from './sounds.js';
import { parseState, stateFor, VIEWS } from './state.js';
import { elapsed, lap, newStopwatch, pauseStopwatch, renameLap, resetStopwatch, startStopwatch } from './stopwatch.js';
import { setUpStopwatch } from './stopwatch-view.js';
import { alertFor, busyFor, countdownEvent, pomodoroEvent, runningClocks, statusFor, titleFor } from './summary.js';

const $ = (id) => document.getElementById(id);

/** Where things are kept: `brink.storage.synced` and `brink.storage.local`. */
const KEYS = { settings: 'settings', presets: 'presets', rounds: 'pomodoro-rounds' };

/** Reads a stored value; null if there's none or it can't be read. */
async function load(area, key) {
  try {
    return await brink.storage[area].get(key);
  } catch (error) {
    console.error(`Timer: reading ${key} failed.`, error);
    return null;
  }
}

function save(area, key, value) {
  brink.storage[area].set(key, value).catch((error) => console.error(`Timer: saving ${key} failed.`, error));
}

// MARK: - What the tab holds

let view = parseState(brink.tab.state).view;
let settings = parseSettings(await load('synced', KEYS.settings));
let presets = parsePresets(await load('synced', KEYS.presets));
let rounds = parseRoundsRecord(await load('local', KEYS.rounds));

/** The countdowns, newest first. */
let countdowns = [];
let nextId = 1;
let stopwatch = newStopwatch();
let pomodoro = newPomodoro();

const player = createPlayer();

// MARK: - Countdowns

/** Makes a countdown, running or paused as Begin immediately says; returns a message if it can't. */
function startNew(name, duration) {
  if (countdowns.length >= MAX_COUNTDOWNS) return `There can be ${MAX_COUNTDOWNS} timers at once. Remove one first.`;
  player.unlock();
  const made = { id: nextId++, name, duration };
  const countdown = settings.beginImmediately ? startCountdown(made, Date.now()) : createCountdown(made);
  countdowns = [countdown, ...countdowns];
  const what = settings.beginImmediately ? 'started' : 'made, paused';
  announce(`${countdownLabel(countdown)} ${what}: ${describeDuration(duration)}.`);
  update();
  return null;
}

/** What each of a countdown's buttons does. */
const COUNTDOWN_ACTIONS = {
  pause: pauseCountdown,
  resume: resumeCountdown,
  restart: restartCountdown,
  'add-minute': addMinute,
};

const countdownsView = setUpCountdowns({
  start(name, length) {
    const { duration, error } = durationFromUnits(length);
    return error ?? startNew(name, duration);
  },
  startPreset(index, name) {
    const preset = presets[index];
    // A name typed in the form wins over the preset's own.
    return preset ? startNew(cleanName(name) || preset.name, presetDuration(preset)) : null;
  },
  act(action, id) {
    const now = Date.now();
    if (action === 'cancel') {
      countdowns = countdowns.filter((countdown) => countdown.id !== id);
    } else if (COUNTDOWN_ACTIONS[action]) {
      if (action !== 'pause') player.unlock();
      countdowns = countdowns.map((countdown) => (countdown.id === id ? COUNTDOWN_ACTIONS[action](countdown, now) : countdown));
    }
    update();
  },
  rename(id, name) {
    countdowns = countdowns.map((countdown) => (countdown.id === id ? renameCountdown(countdown, name) : countdown));
    update();
  },
  setBeginImmediately(on) {
    changeSettings({ beginImmediately: on });
  },
});

// MARK: - The stopwatch

const stopwatchView = setUpStopwatch({
  toggle() {
    const now = Date.now();
    stopwatch = stopwatch.status === 'running' ? pauseStopwatch(stopwatch, now) : startStopwatch(stopwatch, now);
    update();
  },
  lap() {
    stopwatch = lap(stopwatch, Date.now());
    update();
  },
  reset() {
    stopwatch = resetStopwatch();
    update();
  },
  renameLap(number, name) {
    stopwatch = renameLap(stopwatch, number, name);
    update();
  },
});

// MARK: - Pomodoro

const pomodoroView = setUpPomodoro({
  toggle() {
    const now = Date.now();
    if (pomodoro.status === 'running') {
      pomodoro = pausePomodoro(pomodoro, now);
    } else {
      player.unlock();
      pomodoro = startPomodoro(pomodoro, pomodoroLengths(settings), now);
    }
    update();
  },
  skip() {
    pomodoro = skipBreak(pomodoro);
    update();
  },
  reset() {
    pomodoro = resetPomodoro();
    update();
  },
  changeRound(by) {
    pomodoro = changeRound(pomodoro, by, pomodoroLengths(settings));
    update();
  },
});

/** Counts a round of work done at `at`, here and for other tabs. */
function countRound(at) {
  rounds = addRound(rounds, at);
  save('local', KEYS.rounds, rounds);
}

// MARK: - Settings and presets

/** The user changed a setting: here, and for other tabs. */
function changeSettings(changes) {
  settings = { ...settings, ...changes };
  save('synced', KEYS.settings, settings);
  showSettings();
}

/** Shows the settings where they show: the panel, and the countdowns' Begin immediately. */
function showSettings() {
  settingsPanel.refresh();
  countdownsView.showSettings(settings);
  update();
}

const settingsPanel = setUpSettings({
  current: () => ({ settings, presets }),
  change: changeSettings,
  addPreset(preset) {
    const result = addPreset(presets, preset);
    if (result.error) return result.error;
    changePresets(result.presets);
    return null;
  },
  removePreset(index) {
    changePresets(removePreset(presets, index));
  },
  playSound(id) {
    player.unlock();
    player.play(id);
  },
});

function changePresets(changed) {
  presets = changed;
  save('synced', KEYS.presets, presets);
  countdownsView.showPresets(presets);
  settingsPanel.refresh();
}

// Another tab changed the settings, the presets or today's rounds.
brink.on('storage', ({ area, key, value }) => {
  if (area === 'synced' && key === KEYS.settings) {
    settings = parseSettings(value);
    showSettings();
  } else if (area === 'synced' && key === KEYS.presets) {
    presets = parsePresets(value);
    countdownsView.showPresets(presets);
    settingsPanel.refresh();
  } else if (area === 'local' && key === KEYS.rounds) {
    rounds = parseRoundsRecord(value);
    update();
  }
});

// MARK: - Time's up

const announcer = $('announce');

/** Says something to screen readers. */
function announce(text) {
  announcer.textContent = '';
  // A moment later, so saying the same thing twice is still said.
  setTimeout(() => {
    announcer.textContent = text;
  }, 50);
}

/** Finishes whatever's over at `now`, and alerts once for all of it, as the settings say. */
function finishWhatsDue(now) {
  const due = finishDue(countdowns, now);
  countdowns = due.countdowns;
  const advanced = advancePomodoro(pomodoro, pomodoroLengths(settings), now);
  pomodoro = advanced.pomodoro;
  for (const event of advanced.events) {
    if (event.type === 'work-done') countRound(event.at);
  }

  const events = [...due.finished.map(countdownEvent), ...advanced.events.map(pomodoroEvent)];
  if (events.length === 0) return;
  const { title, message } = alertFor(events);
  announce(`${title}: ${message}`);
  if (settings.sound) player.play(settings.soundName);
  if (settings.popup) brink.alert({ title, message }).catch((error) => console.error('Timer: the pop-up failed.', error));
}

// MARK: - The views

/** Whether the tab can be seen, so it's worth drawing. */
function isShowing() {
  return brink.tab.visible && document.visibilityState !== 'hidden';
}

const viewTabs = [...document.querySelectorAll('[role="tab"]')];

/** Shows a view, and remembers it with the tab when the user picked it. */
function showView(name, { remember = true } = {}) {
  view = name;
  for (const tab of viewTabs) {
    const selected = tab.dataset.view === view;
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(tab.dataset.view).hidden = !selected;
  }
  if (remember) brink.tab.saveState(stateFor({ view })).catch((error) => console.error('Timer: saving the tab failed.', error));
  render(Date.now());
  update();
}

for (const tab of viewTabs) tab.addEventListener('click', () => showView(tab.dataset.view));

// The arrow keys, Home and End move between the views, as tabs do.
$('view-countdowns').parentElement.addEventListener('keydown', (event) => {
  const index = VIEWS.indexOf(view);
  const moves = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: VIEWS.length - 1 };
  if (!(event.key in moves)) return;
  event.preventDefault();
  const next = VIEWS[(moves[event.key] + VIEWS.length) % VIEWS.length];
  showView(next);
  $(`view-${next}`).focus();
});

/** Draws the view that shows, and marks the other views' tabs while something in them runs. */
function render(now) {
  if (view === 'countdowns') countdownsView.render(countdowns, now);
  else if (view === 'stopwatch') stopwatchView.render(stopwatch, now);
  else pomodoroView.render(pomodoro, pomodoroLengths(settings), roundsToday(rounds, now), now);

  const running = {
    countdowns: countdowns.some((countdown) => countdown.status === 'running'),
    stopwatch: stopwatch.status === 'running',
    pomodoro: pomodoro.status === 'running',
  };
  for (const tab of viewTabs) tab.classList.toggle('running', running[tab.dataset.view]);
}

// MARK: - Telling Brink

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dayTimeFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });

/** An end time as the status line says it: "3:45 PM", or "Tue 9:00 AM" on another day. */
function formatTime(time) {
  return localDay(time) === localDay(Date.now()) ? timeFormat.format(time) : dayTimeFormat.format(time);
}

/** What was last sent, so nothing is sent twice. */
const sent = { title: undefined, status: undefined, busy: undefined };
/** When the title was last sent, by `performance.now()`, which the Mac's clock being set doesn't move. */
let titleSentAt = -Infinity;
let titleTimer = null;
/** The title changes at most once a second. */
const TITLE_INTERVAL = 1000;

function updateTab(now) {
  const title = titleFor({ countdowns, pomodoro }, now);
  if (title !== sent.title) {
    const wait = titleSentAt + TITLE_INTERVAL - performance.now();
    if (wait <= 0) {
      sent.title = title;
      titleSentAt = performance.now();
      brink.tab.setTitle(title).catch((error) => console.error('Timer: setting the title failed.', error));
    } else if (titleTimer === null) {
      titleTimer = setTimeout(() => {
        titleTimer = null;
        updateTab(Date.now());
      }, wait);
    }
  }

  const status = statusFor({ countdowns, pomodoro }, formatTime);
  if (status !== sent.status) {
    sent.status = status;
    brink.tab.setStatus(status).catch((error) => console.error('Timer: setting the status failed.', error));
  }

  const busy = busyFor({ countdowns, stopwatch, pomodoro });
  if (busy !== sent.busy) {
    sent.busy = busy;
    brink.tab.setBusy(busy).catch((error) => console.error('Timer: setting busy failed.', error));
  }
}

// MARK: - Keeping time

let alarm = null;
let alarmAt = null;
let tick = null;

/**
 * Sets the alarm for the soonest end time, as a one-shot timer. It's set again only when that
 * time changes, so it isn't a chain of timers a hidden page would slow down.
 */
function setAlarm(now) {
  const [soonest] = runningClocks({ countdowns, pomodoro });
  const at = soonest ? soonest.endsAt : null;
  if (at === alarmAt) return;
  clearTimeout(alarm);
  alarm = null;
  alarmAt = at;
  if (at === null) return;
  alarm = setTimeout(() => {
    alarm = null;
    alarmAt = null;
    update();
  }, Math.max(0, at - now));
}

/**
 * Sets the next redraw: when the display next changes. Shown, that's each countdown's next second
 * and the stopwatch's next tenth; hidden, just the soonest countdown's, for the title.
 */
function setTick(now) {
  clearTimeout(tick);
  tick = null;
  const showing = isShowing();
  const clocks = runningClocks({ countdowns, pomodoro });
  const delays = (showing ? clocks : clocks.slice(0, 1)).map((clock) => nextSecondDelay(clock.endsAt - now));
  if (showing && view === 'stopwatch' && stopwatch.status === 'running') delays.push(nextTenthDelay(elapsed(stopwatch, now)));
  if (delays.length > 0) tick = setTimeout(update, Math.min(...delays));
}

/** Brings everything up to date: what's over, the view, the tab, and the timers. */
function update() {
  const now = Date.now();
  finishWhatsDue(now);
  if (isShowing()) render(now);
  updateTab(now);
  setAlarm(now);
  setTick(now);
}

// Back in view, the timers may have run late: check at once.
brink.on('show', update);
brink.on('hide', update);
document.addEventListener('visibilitychange', update);

// Taking the keyboard focus, with nothing focused yet: ready to type a duration, or to Start.
brink.on('focus', () => {
  update();
  if (document.activeElement !== document.body && document.activeElement !== null) return;
  if (view === 'countdowns') countdownsView.focus();
  else if (view === 'stopwatch') stopwatchView.focus();
  else pomodoroView.focus();
});

countdownsView.showPresets(presets);
countdownsView.showSettings(settings);
showView(view, { remember: false });
