/**
 * Jokes: a joke from JokeAPI in a tab, and a new one each time the tab comes into view, as when
 * Brink's panel opens on it. A joke in two parts shows its setup first, and its punchline when
 * asked for (Tell Me, Space or Return). The request and the reading of the answer are in joke.js.
 *
 * Local storage keeps the last joke, shown while a new one comes or when JokeAPI can't be
 * reached, and the IDs of recent ones, so the same joke doesn't come round again soon.
 */
import { JOKE_URL, JokeError, keptJoke, readJoke, remember } from './joke.js';

const $ = (id) => document.getElementById(id);

/** A tab coming back into view sooner than this after a joke keeps it. */
const KEEP_FOR = 3000;
/** Tries for a joke not seen lately, or after an answer that a retry may fix. */
const TRIES = 3;

let joke = null;
let revealed = false;
let problem = null;
let loading = false;
let fetchedAt = 0;

// MARK: - Fetching

/** Why `brink.fetch` failed, for the tab. */
function fetchProblem(error) {
  if (error.code === 'timeout') return 'JokeAPI took too long to answer.';
  if (error.code === 'network') return 'Couldn’t reach JokeAPI. Check the Mac’s connection.';
  return `Couldn’t ask JokeAPI for a joke: ${error.message}`;
}

async function fetchJoke() {
  const recent = (await brink.storage.local.get('recent').catch(() => null)) ?? [];
  for (let attempt = 1; ; attempt++) {
    let response;
    try {
      response = await brink.fetch(JOKE_URL, { headers: { Accept: 'application/json' } });
    } catch (error) {
      throw new JokeError(fetchProblem(error));
    }
    let next;
    try {
      next = readJoke(response);
    } catch (error) {
      if (error instanceof JokeError && error.retry && attempt < TRIES) continue;
      throw error;
    }
    if (attempt < TRIES && next.id !== null && recent.includes(next.id)) continue;
    await brink.storage.local.set('recent', remember(recent, next.id)).catch(() => {});
    return next;
  }
}

/** Gets a new joke; `automatic` for one the tab coming into view asks for, which a recent joke stops. */
async function newJoke({ automatic = false } = {}) {
  if (loading || (automatic && Date.now() - fetchedAt < KEEP_FOR)) return;
  loading = true;
  fetchedAt = Date.now();
  render();
  try {
    joke = await fetchJoke();
    revealed = false;
    problem = null;
    brink.storage.local.set('last', joke).catch(() => {});
  } catch (error) {
    problem = error instanceof JokeError ? error.message : 'Something went wrong getting a joke.';
    if (!(error instanceof JokeError)) console.error('Jokes: getting a joke failed.', error);
  } finally {
    loading = false;
    render();
  }
}

// MARK: - Showing

function setText(id, text) {
  const element = $(id);
  if (element.textContent !== text) element.textContent = text;
}

function render() {
  const twoPart = joke !== null && joke.delivery !== null;
  $('joke').setAttribute('aria-busy', String(loading && joke === null));
  setText('category', joke?.category ?? '');
  setText('setup', joke?.setup ?? '');
  setText('delivery', joke?.delivery ?? '');
  $('delivery').hidden = !(twoPart && revealed);
  $('problem').hidden = problem === null;
  setText('problem', problem ?? '');
  $('reveal').hidden = !twoPart || revealed;
  $('another').disabled = loading;
  setText('another', loading ? 'Getting a Joke…' : 'Another Joke');
  brink.tab.setStatus(joke?.category ?? '');
}

function reveal() {
  if (joke?.delivery === null || revealed) return;
  revealed = true;
  render();
  // The button that had the focus is gone: keep the keys with the page.
  if (document.activeElement === document.body || !document.activeElement) $('another').focus({ preventScroll: true });
}

$('reveal').addEventListener('click', reveal);
$('another').addEventListener('click', () => newJoke());
$('joke').addEventListener('click', reveal);

// Space or Return: the punchline, then another joke. Keys meant for a button or link go to it.
document.addEventListener('keydown', (event) => {
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
  if (event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement) return;
  if (event.code !== 'Space' && event.code !== 'Enter' && event.code !== 'NumpadEnter') return;
  event.preventDefault();
  if (joke && joke.delivery !== null && !revealed) reveal();
  else newJoke();
});

// A new joke each time the tab comes into view.
brink.on('show', () => newJoke({ automatic: true }));

// MARK: - Starting

joke = keptJoke(await brink.storage.local.get('last').catch(() => null));
revealed = joke !== null;
render();
if (brink.tab.visible) newJoke();
