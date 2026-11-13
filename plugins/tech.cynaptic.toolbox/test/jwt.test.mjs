/**
 * Tests for the JWT tool (tools/jwt.js): RFC 7519's example, with its `exp` against a fixed now,
 * what a pasted token may have round it, encrypted tokens, and errors.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import jwt, { cleanToken, localeTag, relativeTime, timeClaims } from '../tools/jwt.js';
import { testEnv } from './corpus.mjs';

/** RFC 7519, 3.1. Its `exp` is 1300819380: 2011-03-22 18:43:00 UTC. */
const RFC_TOKEN = 'eyJ0eXAiOiJKV1QiLA0KICJhbGciOiJIUzI1NiJ9' +
  '.eyJpc3MiOiJqb2UiLA0KICJleHAiOjEzMDA4MTkzODAsDQogImh0dHA6Ly9leGFtcGxlLmNvbS9pc19yb290Ijp0cnVlfQ' +
  '.dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const EXP = 1300819380 * 1000;
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

test('RFC 7519\'s example: header, payload and signature', async () => {
  const result = await jwt.decode(RFC_TOKEN, {}, testEnv(EXP - 2 * DAY));
  assert.equal(result.kind, 'view');
  assert.equal(result.view, 'jwt');
  assert.deepEqual(result.data.header, { typ: 'JWT', alg: 'HS256' });
  assert.equal(result.data.headerText, '{\n  "typ": "JWT",\n  "alg": "HS256"\n}');
  assert.deepEqual(result.data.payload, { iss: 'joe', exp: 1300819380, 'http://example.com/is_root': true });
  assert.equal(result.data.signature, 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk');
  assert.equal(result.data.encrypted, false);
});

test('its exp against a fixed now: expires in 2 days, or expired 3 hours ago', async () => {
  const before = (await jwt.decode(RFC_TOKEN, {}, testEnv(EXP - 2 * DAY))).data.claims;
  assert.equal(before.length, 1);
  assert.equal(before[0].name, 'exp');
  assert.equal(before[0].prefix, 'expires');
  assert.equal(before[0].relative, 'in 2 days');
  assert.equal(before[0].expired, false);
  // In the time zone the tests run in.
  assert.match(before[0].date, /^Mar 2[1-3], 2011, \d{1,2}:\d\d:00 [AP]M /);
  const after = (await jwt.decode(RFC_TOKEN, {}, testEnv(EXP + 3 * HOUR))).data.claims;
  assert.equal(after[0].prefix, 'expired');
  assert.equal(after[0].relative, '3 hours ago');
  assert.equal(after[0].expired, true);
});

test('every time claim gets a note; others and odd values don\'t', () => {
  const now = Date.UTC(2026, 0, 1);
  const env = { locale: { identifier: 'de_DE', hour12: false }, now: () => now };
  const seconds = now / 1000;
  const claims = timeClaims({ iat: seconds - 120, nbf: seconds + 30, auth_time: seconds - 400 * 86400, exp: 'soon', sub: 5 }, env);
  assert.deepEqual(claims.map((claim) => [claim.name, claim.prefix, claim.relative]), [
    ['iat', '', 'vor 2 Minuten'], ['nbf', '', 'in 30 Sekunden'], ['auth_time', '', 'letztes Jahr'],
  ]);
  assert.match(claims[0].date, /^\d\d\.\d\d\.20\d\d, \d\d:\d\d:00 /);
  assert.deepEqual(timeClaims({ exp: 1e300 }, env), []);
  assert.deepEqual(timeClaims([1, 2], env), []);
});

test('relative times use the largest whole unit', () => {
  const now = 0;
  assert.equal(relativeTime(now + 1000, now, 'en'), 'in 1 second');
  assert.equal(relativeTime(now - 90 * 60 * 1000, now, 'en'), '2 hours ago');
  assert.equal(relativeTime(now + DAY, now, 'en'), 'tomorrow');
  assert.equal(relativeTime(now, now, 'en'), 'now');
});

test('the Mac\'s locale with an underscore still works', () => {
  assert.equal(localeTag('en_US'), 'en-US');
  assert.equal(localeTag(''), undefined);
  assert.equal(localeTag('not a locale!'), undefined);
});

test('a token may have whitespace, quotes, Bearer or Authorization round it', async () => {
  for (const text of [`  ${RFC_TOKEN}\n`, `"${RFC_TOKEN}"`, `'${RFC_TOKEN}'`, `Bearer ${RFC_TOKEN}`, `Authorization: Bearer ${RFC_TOKEN}`]) {
    assert.equal(cleanToken(text).token, RFC_TOKEN, text);
    assert.equal((await jwt.decode(text, {}, testEnv())).data.payload.iss, 'joe', text);
  }
});

test('an unsigned token has an empty signature', async () => {
  const result = await jwt.decode('eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.', {}, testEnv());
  assert.equal(result.data.signature, '');
  assert.deepEqual(result.data.payload, { sub: '1' });
});

test('an encrypted token (JWE) shows its header only', async () => {
  const token = 'eyJhbGciOiJSU0EtT0FFUCIsImVuYyI6IkEyNTZHQ00ifQ.OKOawDo13gRp2ojaHV7LFpZcgV7T6DVZKTyKOMTYUmKoTCVJRgckCL9kiMT03JGe' +
    'ipsEdY3mx_etLbbWSrFr05kLzcSr4qKAq7YN7e9jwQRb23nfa6c9d-StnImGyFDbSv04uVuxIp5Zms1gNxKKK2Da14B8S4rzVRltdYwam_lDp5XnZAYp' +
    'Qdb76FdIKLaVmqgfwX7XWRxv2322i-vDxRfqNzo_tETKzpVLzfiwQyeyPGLBIO56YJ7eObdv0je81860ppamavo35UgoRdbYaBcoh9QcfylQr66oc6vF' +
    'WXRcZ_ZT2LawVCWTIy3brGPi6UklfCpIMfIjf7iGdXKHzg.48V1_ALb6US04U3b.5eym8TW_c8SuK0ltJ3rpYIzOeDQz7TALvtu6UG9oMo4vpzs9tX_EF' +
    'ShS8iB7j6jiSdiwkIr3ajwQzaBtQD_A.XFBoMYUZodetZdvTiFvSkQ';
  const result = await jwt.decode(token, {}, testEnv());
  assert.equal(result.data.encrypted, true);
  assert.deepEqual(result.data.header, { alg: 'RSA-OAEP', enc: 'A256GCM' });
  assert.deepEqual(result.notes, [{ text: 'This is an encrypted JWT (JWE). Toolbox can show its header only.' }]);
});

test('errors: the number of parts, and which part isn\'t Base64url or JSON', async () => {
  const env = testEnv();
  await assert.rejects(jwt.decode('abc.def', {}, env), { message: 'A JWT has three parts separated by dots; this has 2' });
  await assert.rejects(jwt.decode('a.b.c.d', {}, env), { message: 'A JWT has three parts separated by dots; this has 4' });
  await assert.rejects(jwt.decode('', {}, env), { message: 'A JWT has three parts separated by dots; this has 1' });
  await assert.rejects(jwt.decode('ey#.e30.', {}, env), { message: 'The header isn’t Base64url', position: 1 });
  await assert.rejects(jwt.decode('  e30.bm90IGpzb24.', {}, env), { message: 'The payload isn’t JSON', position: 7 });
  await assert.rejects(jwt.decode('e30.e30.a+b', {}, env), { message: 'The signature isn’t Base64url', position: 9 });
  await assert.rejects(jwt.decode('bm9wZQ.e30.', {}, env), { message: 'The header isn’t JSON', position: 1 });
});
