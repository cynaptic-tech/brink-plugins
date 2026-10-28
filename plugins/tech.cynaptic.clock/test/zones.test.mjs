/**
 * Tests for the clock's time zones (zones.js): city names from zone IDs, the list the picker
 * offers, and searching it.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cityName, isTimeZone, searchText, searchZones, zoneChoices } from '../zones.js';

test('a zone\'s city comes from its ID', () => {
  assert.equal(cityName('America/New_York'), 'New York');
  assert.equal(cityName('Europe/Paris'), 'Paris');
  assert.equal(cityName('America/Port-au-Prince'), 'Port-au-Prince');
  assert.equal(cityName('America/St_Lucia'), 'St. Lucia');
  assert.equal(cityName('America/St_Johns'), 'St. John’s');
  assert.equal(cityName('America/Sao_Paulo'), 'São Paulo');
});

test('older IDs get today\'s city names', () => {
  assert.equal(cityName('Asia/Calcutta'), 'Kolkata');
  assert.equal(cityName('Asia/Kolkata'), 'Kolkata');
  assert.equal(cityName('Asia/Saigon'), 'Ho Chi Minh City');
  assert.equal(cityName('Europe/Kiev'), 'Kyiv');
  assert.equal(cityName('America/Godthab'), 'Nuuk');
});

test('a zone within a state or country says which', () => {
  assert.equal(cityName('America/Indiana/Knox'), 'Knox, Indiana');
  assert.equal(cityName('America/North_Dakota/New_Salem'), 'New Salem, North Dakota');
  assert.equal(cityName('America/Argentina/Buenos_Aires'), 'Buenos Aires, Argentina');
});

test('UTC and fixed offsets', () => {
  assert.equal(cityName('UTC'), 'UTC');
  assert.equal(cityName('Etc/UTC'), 'UTC');
  // Etc/GMT+5 is five hours behind UTC.
  assert.equal(cityName('Etc/GMT+5'), 'GMT−5');
  assert.equal(cityName('Etc/GMT-9'), 'GMT+9');
});

test('time zones Intl knows, and what isn\'t one', () => {
  assert.equal(isTimeZone('Asia/Tokyo'), true);
  assert.equal(isTimeZone('Asia/Calcutta'), true);
  assert.equal(isTimeZone('UTC'), true);
  assert.equal(isTimeZone('Mars/Olympus_Mons'), false);
  assert.equal(isTimeZone(''), false);
  assert.equal(isTimeZone(null), false);
  assert.equal(isTimeZone(42), false);
});

test('search text ignores case, accents and punctuation', () => {
  assert.equal(searchText('St. John’s'), 'st johns');
  assert.equal(searchText('São Paulo'), 'sao paulo');
  assert.equal(searchText('Port-au-Prince'), 'port au prince');
  assert.equal(searchText('America/New_York'), 'america new york');
  assert.equal(searchText('  NEW   york '), 'new york');
});

test('the picker lists cities and UTC, sorted, without Etc offsets', () => {
  const choices = zoneChoices(['Europe/Paris', 'Etc/GMT+5', 'Asia/Calcutta', 'America/New_York', 'EST5EDT', 'Etc/UTC']);
  assert.deepEqual(choices.map((choice) => choice.name), ['Kolkata', 'New York', 'Paris', 'UTC']);
  assert.deepEqual(choices.map((choice) => choice.zone), ['Asia/Calcutta', 'America/New_York', 'Europe/Paris', 'UTC']);
});

test('every zone Intl lists gets a distinct city name', () => {
  const choices = zoneChoices();
  assert.ok(choices.length > 300);
  assert.ok(choices.some((choice) => choice.zone === 'Asia/Tokyo'));
  assert.ok(choices.some((choice) => choice.zone === 'UTC'));
  assert.ok(choices.every((choice) => !choice.zone.startsWith('Etc/') && choice.name !== '' && !choice.name.includes('_')));
  const names = choices.map((choice) => choice.name);
  assert.equal(new Set(names).size, names.length);
});

test('searching ranks names that start with the text first', () => {
  const choices = zoneChoices(['America/New_York', 'America/North_Dakota/New_Salem', 'Europe/Paris', 'Asia/Calcutta',
    'America/Sao_Paulo', 'Africa/Sao_Tome', 'Europe/London', 'America/Indiana/Knox']);
  const names = (query) => searchZones(choices, query).map((choice) => choice.name);
  assert.deepEqual(names('new'), ['New Salem, North Dakota', 'New York']);
  assert.deepEqual(names('NEW Y'), ['New York']);
  // A word in the name, then anywhere in it, then the zone ID.
  assert.deepEqual(names('york'), ['New York']);
  assert.deepEqual(names('ondo'), ['London']);
  assert.deepEqual(names('dakota'), ['New Salem, North Dakota']);
  assert.deepEqual(names('calcutta'), ['Kolkata']);
  assert.deepEqual(names('sao'), ['São Paulo', 'São Tomé']);
  assert.deepEqual(names('indiana'), ['Knox, Indiana']);
  assert.deepEqual(names('europe'), ['London', 'Paris']);
  assert.deepEqual(names('zzz'), []);
  assert.equal(names('').length, choices.length);
  assert.equal(names('   ').length, choices.length);
});

test('a name match outranks a zone ID match', () => {
  // "par" starts both names, which keep their order; "amer" is only in an ID; "kyo" is inside a name.
  const choices = zoneChoices(['America/Paramaribo', 'Europe/Paris', 'Asia/Tokyo']);
  assert.deepEqual(searchZones(choices, 'par').map((choice) => choice.name), ['Paramaribo', 'Paris']);
  assert.deepEqual(searchZones(choices, 'amer').map((choice) => choice.name), ['Paramaribo']);
  assert.deepEqual(searchZones(choices, 'kyo').map((choice) => choice.name), ['Tokyo']);
});
