/**
 * Tests for tools/keys.mjs, with keys made in memory, stand-in terminals and a temporary folder:
 * nothing here asks for a real key.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { after, describe, test } from 'node:test';
import {
  askForKey,
  check,
  generate,
  generateKeyPair,
  privateKeyFrom,
  publicKeyFromRaw,
  rawPublicKey,
  sign,
  verify,
} from '../keys.mjs';

/** A stand-in for a terminal: what's typed is `keys`, sent once the prompt is written. */
function terminal(keys) {
  const input = new PassThrough();
  input.isTTY = true;
  input.modes = [];
  input.setRawMode = (on) => input.modes.push(on);
  const output = new PassThrough();
  output.text = '';
  output.on('data', (chunk) => {
    output.text += chunk;
    if (output.text.endsWith(': ')) setImmediate(() => input.write(keys));
  });
  return { input, output };
}

describe('keys', () => {
  test('a new key pair: PKCS #8 private key, 32-byte raw public key', () => {
    const { privateKey, publicKey: raw } = generateKeyPair();
    const key = privateKeyFrom(privateKey);
    assert.equal(key.asymmetricKeyType, 'ed25519');
    assert.equal(Buffer.from(raw, 'base64').length, 32);
    assert.equal(rawPublicKey(key), raw);
  });

  test('a signature verifies with the raw public key, and not for other data', () => {
    const { privateKey, publicKey: raw } = generateKeyPair();
    const index = JSON.stringify([{ id: 'com.example.weather', version: '1.0.0' }]);
    const signature = sign(index, privateKeyFrom(privateKey));
    assert.equal(Buffer.from(signature, 'base64').length, 64);
    assert.equal(verify(index, signature, publicKeyFromRaw(raw)), true);
    assert.equal(verify(`${index} `, signature, publicKeyFromRaw(raw)), false);
    assert.equal(verify(index, signature, publicKeyFromRaw(generateKeyPair().publicKey)), false);
  });

  test('the raw public key is the last 32 bytes of its SPKI form, as CryptoKit expects', () => {
    const { privateKey, publicKey: raw } = generateKeyPair();
    const spki = crypto.createPublicKey(privateKeyFrom(privateKey)).export({ type: 'spki', format: 'der' });
    assert.equal(spki.subarray(-32).toString('base64'), raw);
  });

  test('only Ed25519 keys are taken', () => {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const stored = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');
    assert.throws(() => privateKeyFrom(stored), /not Ed25519/);
  });
});

describe('asking for the key', () => {
  test('reads what\'s typed at the prompt, without showing it, and leaves raw mode', async () => {
    const { privateKey } = generateKeyPair();
    const { input, output } = terminal(`${privateKey}\r`);
    assert.equal(await askForKey('Key: ', { input, output }), privateKey);
    assert.equal(output.text, 'Key: \n');
    assert.deepEqual(input.modes, [true, false]);
  });

  test('backspace takes back what was typed', async () => {
    const { input, output } = terminal('abx\u007fc\r');
    assert.equal(await askForKey('Key: ', { input, output }), 'abc');
  });

  test('⌃C and an empty answer are refused', async () => {
    const cancelled = terminal('abc\u0003');
    await assert.rejects(askForKey('Key: ', cancelled), /Cancelled/);
    assert.deepEqual(cancelled.input.modes, [true, false]);
    await assert.rejects(askForKey('Key: ', terminal('  \r')), /No key was given/);
  });

  test('reads a pipe when standard input isn\'t a terminal, with no prompt', async () => {
    const output = new PassThrough();
    let written = '';
    output.on('data', (chunk) => (written += chunk));
    assert.equal(await askForKey('Key: ', { input: Readable.from(['abc', 'def\n']), output }), 'abcdef');
    assert.equal(written, '');
    await assert.rejects(askForKey('Key: ', { input: Readable.from(['\n']), output }), /No key was given/);
  });

  test('check says whether a key is the one Brink holds', () => {
    const { privateKey, publicKey } = generateKeyPair();
    assert.deepEqual(check(privateKey, publicKey), { publicKey, matches: true });
    assert.equal(check(privateKey, generateKeyPair().publicKey).matches, false);
    assert.throws(() => check('not a key', publicKey), /isn't a private key/);
  });
});

describe('making a key', () => {
  const folder = mkdtemp(path.join(os.tmpdir(), 'brink-keys-'));
  after(async () => rm(await folder, { recursive: true, force: true }));

  test('generate writes the private key to a new file only this user can read, and returns its public key', async () => {
    const file = path.join(await folder, 'key.txt');
    const raw = generate(file);
    assert.equal(rawPublicKey(privateKeyFrom(await readFile(file, 'utf8'))), raw);
    assert.equal((await stat(file)).mode & 0o777, 0o600);
  });

  test('generate refuses a file that\'s already there, and changes nothing', async () => {
    const file = path.join(await folder, 'existing.txt');
    await writeFile(file, 'kept\n');
    assert.throws(() => generate(file), /already exists; nothing was written/);
    assert.equal(await readFile(file, 'utf8'), 'kept\n');
  });

  test('generate refuses a file inside the repository, where it could be committed', async () => {
    const repo = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
    for (const file of [path.join(repo, 'signing-key.txt'), path.join(repo, 'tools', 'key.txt'), path.join(repo, '..foo', 'key.txt')]) {
      assert.throws(() => generate(file), /is inside the repository, where it could be committed/);
      await assert.rejects(stat(file), { code: 'ENOENT' });
    }
  });
});
