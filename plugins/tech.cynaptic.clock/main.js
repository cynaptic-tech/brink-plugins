/**
 * Clock: the current time in a tab, in the Mac's time zone or a city's, digital or analog, with
 * a name above it and its zone under it if the user likes. Each tab keeps its settings in its
 * state (state.js). The logic is in clock.js, zones.js and face.js, and the settings panel in
 * panel.js; this module draws the clock and keeps it ticking.
 */
import {
  machineTime, macPrefersTwelveHour, nextTickDelay, relationText, systemZone, timeParts, widestTimeParts, zoneLine,
  zoneTime,
} from './clock.js';
import { dialNumerals, dialTicks, fitFontSize, handAngles } from './face.js';
import { setUpPanel } from './panel.js';
import { parseState, showsAmPm, showsZone, stateFor, usesTwelveHour } from './state.js';
import { cityName } from './zones.js';

const $ = (id) => document.getElementById(id);
const SVG = 'http://www.w3.org/2000/svg';
const SECOND = 1000;
const MINUTE = 60 * SECOND;

let settings = parseState(brink.tab.state);
// The Mac's zone and 12- or 24-hour preference (`brink.locale`), checked again on every tick and on `show`.
let macZone = systemZone();
let macTwelveHour = macPrefersTwelveHour(brink.locale);

const zone = () => settings.zone ?? macZone;
const twelveHour = () => usesTwelveHour(settings, macTwelveHour);
const amPm = () => showsAmPm(settings, macTwelveHour);
/** The tab's name as Brink shows it: the city, or the plugin's name for the Mac's zone. */
const tabName = () => (settings.zone ? cityName(settings.zone) : 'Clock');

const panel = setUpPanel({
  current: () => ({ settings, macZone, twelveHour: twelveHour(), amPm: amPm(), showZone: showsZone(settings), tabName: tabName() }),
  change,
});

/** The user changed a setting in the panel: save it with the tab and show it. */
function change(changes) {
  settings = { ...settings, ...changes };
  brink.tab.saveState(stateFor(settings)).catch((error) => console.error('Clock: saving the tab failed.', error));
  updateTab();
  tick();
  fit();
}

// MARK: - The tab's title and status

/** What was last sent, so a tick doesn't send it again. */
let sentTitle;
let sentStatus;

/**
 * The tab's title is the city (Brink shows the plugin's name, Clock, for the Mac's zone), whatever
 * the clock is called; its status is the zone.
 */
function updateTab() {
  const title = settings.zone ? cityName(settings.zone) : null;
  const status = settings.zone ?? `${macZone}, this Mac’s time zone`;
  if (title !== sentTitle) brink.tab.setTitle(title);
  if (status !== sentStatus) brink.tab.setStatus(status);
  sentTitle = title;
  sentStatus = status;
  $('clock').setAttribute('aria-label', settings.zone ? `Time in ${cityName(settings.zone)}` : 'Time on this Mac');
}

/** Whether the Mac's zone or clock preference changed since last asked; if so, the tab follows. */
function checkMac() {
  const nowZone = systemZone();
  const nowTwelveHour = macPrefersTwelveHour(brink.locale);
  if (nowZone === macZone && nowTwelveHour === macTwelveHour) return;
  macZone = nowZone;
  macTwelveHour = nowTwelveHour;
  updateTab();
  panel.refresh();
  fit();
}

// MARK: - Drawing

/** Puts a time's digits and AM or PM in their two spans, in the locale's order. */
function placeTime(digits, period, parts) {
  digits.textContent = parts.time;
  period.textContent = parts.period === '' ? '' : parts.periodFirst ? `${parts.period} ` : ` ${parts.period}`;
  if (parts.periodFirst && digits.previousElementSibling !== period) digits.before(period);
  if (!parts.periodFirst && digits.nextElementSibling !== period) digits.after(period);
}

function drawDigital(now, time) {
  placeTime($('digits'), $('period'), timeParts(now, { zone: zone(), hour12: twelveHour(), seconds: settings.seconds }));
  $('digital').dateTime = machineTime(time, settings.seconds);
}

/** Draws the dial's ticks and numerals, once. */
function buildDial() {
  for (const tick of dialTicks()) {
    const line = document.createElementNS(SVG, 'line');
    for (const name of ['x1', 'y1', 'x2', 'y2']) line.setAttribute(name, String(tick[name]));
    line.setAttribute('class', tick.hour ? 'tick hour' : 'tick');
    $('ticks').append(line);
  }
  const numbers = new Intl.NumberFormat();
  for (const { hour, x, y } of dialNumerals()) {
    const text = document.createElementNS(SVG, 'text');
    text.setAttribute('x', String(x));
    text.setAttribute('y', String(y));
    text.textContent = numbers.format(hour);
    $('numerals').append(text);
  }
}

function drawAnalog(now, time) {
  const angles = handAngles(time, settings.seconds);
  $('hour-hand').setAttribute('transform', `rotate(${angles.hour})`);
  $('minute-hand').setAttribute('transform', `rotate(${angles.minute})`);
  $('second-hand').setAttribute('transform', `rotate(${angles.second})`);
  $('second-hand').style.display = settings.seconds ? '' : 'none';
  // AM or PM on the dial if it shows; read aloud to the minute, whatever the hands show, with AM
  // or PM if the dial has it, else on a 24-hour clock.
  const parts = timeParts(now, { zone: zone(), hour12: amPm(), seconds: false });
  $('analog-period').textContent = parts.period;
  if ($('analog').getAttribute('aria-label') !== parts.text) $('analog').setAttribute('aria-label', parts.text);
}

function draw() {
  const now = new Date();
  const time = zoneTime(now, zone());
  const analog = settings.look === 'analog';
  $('clock').classList.toggle('analog-look', analog);
  $('clock').classList.toggle('digital-look', !analog);
  if (analog) drawAnalog(now, time);
  else drawDigital(now, time);

  // The zone, "Tokyo (GMT+9)", and for another zone than the Mac's how it relates: "Tomorrow, +9 hours".
  const showZone = showsZone(settings);
  const relation = showZone && settings.zone && settings.zone !== macZone ? relationText(now, settings.zone, macZone) : '';
  const moved = [
    showLine($('clock-name'), settings.name),
    showLine($('zone-name'), showZone ? zoneLine(now, zone()) : ''),
    showLine($('relation'), relation),
  ].includes(true);
  if (moved) fit();
}

/** Puts text in one of the lines round the clock, hiding it when there's none. True if it came or went. */
function showLine(line, text) {
  if (line.textContent !== text) line.textContent = text;
  if (line.hidden === (text === '')) return false;
  line.hidden = text === '';
  return true;
}

/** Sizes the digital look's digits to the tab, for the widest time this look shows, so they don't jump at 10:00. */
function fit() {
  if (settings.look !== 'digital') return;
  placeTime($('measure-digits'), $('measure-period'), widestTimeParts({ hour12: twelveHour(), seconds: settings.seconds }));
  const measured = $('measure').getBoundingClientRect();
  const clock = $('clock');
  const style = getComputedStyle(clock);
  const width = clock.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  let height = clock.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
  for (const line of [$('clock-name'), $('zone-name'), $('relation')]) {
    if (!line.hidden) height -= line.offsetHeight + (parseFloat(style.rowGap) || 0);
  }
  const size = fitFontSize({ width, height }, { size: 100, width: measured.width, height: measured.height });
  clock.style.setProperty('--time-size', `${size}px`);
}

// MARK: - Ticking

let timer = null;

/**
 * Draws the time and sets a timer for the next second (or minute, without seconds), aligned to
 * it afresh each time. While the tab is hidden, timers run about once a second, which is enough.
 */
function tick() {
  checkMac();
  draw();
  clearTimeout(timer);
  timer = setTimeout(tick, nextTickDelay(Date.now(), settings.seconds ? SECOND : MINUTE));
}

// Back in view: the timer may have run late, and the Mac may be somewhere else now.
brink.on('show', tick);
brink.on('focus', tick);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') tick();
});
// Brink's font may have changed.
brink.on('theme', fit);
new ResizeObserver(fit).observe($('clock'));

buildDial();
updateTab();
tick();
fit();
