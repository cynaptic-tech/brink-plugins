/**
 * Time zones as the clock offers them: by city, named from their zone IDs
 * ("America/New_York" is New York), from the list `Intl` knows, and searchable by typing. Tested
 * in test/zones.test.mjs.
 */

/**
 * City names that a zone ID's last part doesn't spell. `Intl` lists some zones by their older IDs
 * (WebKit's list has "Asia/Calcutta" and "Europe/Kiev"), IDs have no accents or apostrophes, and
 * a few zones are islands rather than cities.
 */
const CITY_NAMES = {
  Asmera: 'Asmara',
  Asuncion: 'Asunción',
  Bahia_Banderas: 'Bahía de Banderas',
  Belem: 'Belém',
  Bogota: 'Bogotá',
  Busingen: 'Büsingen',
  Calcutta: 'Kolkata',
  Canary: 'Canary Islands',
  Cancun: 'Cancún',
  Chatham: 'Chatham Islands',
  Christmas: 'Christmas Island',
  Ciudad_Juarez: 'Ciudad Juárez',
  Cocos: 'Cocos Islands',
  Coral_Harbour: 'Atikokan',
  Cordoba: 'Córdoba',
  Cuiaba: 'Cuiabá',
  Curacao: 'Curaçao',
  DumontDUrville: 'Dumont d’Urville',
  Easter: 'Easter Island',
  Enderbury: 'Kanton',
  Faeroe: 'Faroe Islands',
  Galapagos: 'Galápagos Islands',
  Godthab: 'Nuuk',
  Katmandu: 'Kathmandu',
  Kiev: 'Kyiv',
  Lome: 'Lomé',
  Lower_Princes: 'Lower Prince’s Quarter',
  Maceio: 'Maceió',
  Merida: 'Mérida',
  Ndjamena: 'N’Djamena',
  Norfolk: 'Norfolk Island',
  Ponape: 'Pohnpei',
  Rangoon: 'Yangon',
  Reykjavik: 'Reykjavík',
  Saigon: 'Ho Chi Minh City',
  Santarem: 'Santarém',
  Sao_Paulo: 'São Paulo',
  Sao_Tome: 'São Tomé',
  St_Barthelemy: 'St. Barthélemy',
  St_Johns: 'St. John’s',
  Truk: 'Chuuk',
  Tucuman: 'Tucumán',
  Wake: 'Wake Island',
};

/** IDs that all mean UTC itself. */
const UTC_IDS = new Set(['UTC', 'UCT', 'GMT', 'Etc/UTC', 'Etc/UCT', 'Etc/GMT', 'Etc/Universal', 'Etc/Zulu', 'Etc/Greenwich']);

/** One part of a zone ID as a name: "New_York" is New York, "St_Lucia" is St. Lucia. */
function partName(part) {
  return CITY_NAMES[part] ?? part.replace(/^St_/, 'St. ').replaceAll('_', ' ');
}

/**
 * A zone's city, for the tab's title and the picker: "America/New_York" is New York and
 * "Asia/Calcutta" is Kolkata. A zone in a state or country of its own says which, as
 * "America/Indiana/Knox" is "Knox, Indiana".
 */
export function cityName(zone) {
  if (UTC_IDS.has(zone)) return 'UTC';
  // Etc/GMT+5 is five hours *behind* UTC: the sign is POSIX's, the other way round.
  const fixed = /^Etc\/GMT([+-])(\d{1,2})$/.exec(zone);
  if (fixed) return `GMT${fixed[1] === '+' ? '−' : '+'}${fixed[2]}`;
  const parts = zone.split('/');
  const city = partName(parts.at(-1));
  return parts.length > 2 ? `${city}, ${partName(parts.at(-2))}` : city;
}

/** Whether `zone` is a time zone `Intl` knows (any it accepts, older IDs included). */
export function isTimeZone(zone) {
  if (typeof zone !== 'string' || zone === '' || zone.length > 100) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** Text as searching compares it: lower case, without accents or punctuation ("St. John’s" is "st johns"). */
export function searchText(text) {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[’'.()]/g, '')
    .replace(/[_\-/,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * A choice in the picker for `zone`: `{ zone, name, nameKey, otherKey }`. The keys are what
 * searching compares: the name, and the zone ID, which holds the region and older names like
 * Calcutta.
 */
export function zoneChoice(zone) {
  const name = cityName(zone);
  return { zone, name, nameKey: searchText(name), otherKey: searchText(zone) };
}

/**
 * Every zone the picker offers, sorted by city: the cities `Intl` lists, and UTC. The Etc/GMT±n
 * zones are left out (they're offsets, with backward signs), and so is any ID with no region.
 * `zones` is for tests; it's `Intl`'s list otherwise.
 */
export function zoneChoices(zones = Intl.supportedValuesOf?.('timeZone') ?? []) {
  const ids = new Set(zones.filter((zone) => zone.includes('/') && !zone.startsWith('Etc/')));
  ids.add('UTC');
  const collator = new Intl.Collator('en', { sensitivity: 'base' });
  return [...ids].map(zoneChoice).sort((a, b) => collator.compare(a.name, b.name) || collator.compare(a.zone, b.zone));
}

/**
 * The choices that match `query`, best first: a name that starts with it, then a name with a word
 * that does, then a name holding it anywhere, then a zone ID holding it ("calcutta", "europe").
 * Within each, the choices keep their order. An empty query matches everything.
 */
export function searchZones(choices, query) {
  const wanted = searchText(query);
  if (wanted === '') return choices.slice();
  const ranked = [];
  for (const choice of choices) {
    let rank;
    if (choice.nameKey.startsWith(wanted)) rank = 0;
    else if (choice.nameKey.split(' ').some((word) => word.startsWith(wanted))) rank = 1;
    else if (choice.nameKey.includes(wanted)) rank = 2;
    else if (choice.otherKey.includes(wanted)) rank = 3;
    else continue;
    ranked.push({ choice, rank });
  }
  // Array.prototype.sort is stable, so equal ranks keep the choices' order.
  return ranked.sort((a, b) => a.rank - b.rank).map((entry) => entry.choice);
}
