/**
 * Frame Check, an example for debugging a plugin's tab: each second it counts the animation frames
 * (requestAnimationFrame), ResizeObserver callbacks and 16 ms timers the page got, and shows them
 * with the page's visibility, focus and size, on the page, in the tab's title and on its status
 * line. At 60 Hz a page in front of the user gets about 60 frames and 60 timers a second; a page
 * whose frames are held back gets few or none, while its timers keep going. Not published.
 */
const $ = (id) => document.getElementById(id);

const counts = { frames: 0, resizes: 0, timers: 0 };

let position = 0;
function onFrame() {
  counts.frames++;
  position = (position + 2) % 100;
  $('mover').style.left = `calc(${position}% - ${position * 0.16}px)`;
  requestAnimationFrame(onFrame);
}
requestAnimationFrame(onFrame);
new ResizeObserver(() => counts.resizes++).observe(document.documentElement);
setInterval(() => counts.timers++, 16);

const log = [];

function report() {
  const facts = {
    Frames: `${counts.frames}/s`,
    Timers: `${counts.timers}/s`,
    Resizes: `${counts.resizes}/s`,
    Visibility: document.visibilityState,
    'Tab visible': String(brink.tab.visible),
    Focus: String(document.hasFocus()),
    Size: `${innerWidth} × ${innerHeight}`,
    'Pixel ratio': String(devicePixelRatio),
  };
  counts.frames = counts.resizes = counts.timers = 0;
  $('now').replaceChildren(...Object.entries(facts).flatMap(([name, value]) => {
    const term = document.createElement('dt');
    term.textContent = name;
    const detail = document.createElement('dd');
    detail.textContent = value;
    const pair = document.createElement('div');
    pair.append(term, detail);
    return [pair];
  }));
  const line = `frames ${facts.Frames} · timers ${facts.Timers} · ${facts.Visibility} · focus ${facts.Focus}`;
  log.unshift(`${new Date().toLocaleTimeString()}  ${line}`);
  log.length = Math.min(log.length, 30);
  $('log').replaceChildren(...log.map((text) => {
    const item = document.createElement('li');
    item.textContent = text;
    return item;
  }));
  brink.tab.setTitle(`Frames ${facts.Frames}`);
  brink.tab.setStatus(line);
}

setInterval(report, 1000);
