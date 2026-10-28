/**
 * Tests for tools/keys.mjs, with keys made in memory and a stand-in for `security`: nothing here
 * touches the keychain.
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, test } from 'node:test';
import {
  KEYCHAIN_ACCOUNT,
  KEYCHAIN_SERVICE,
  generate,
  generateKeyPair,
  privateKeyFrom,
  publicKey,
  publicKeyFromRaw,
  rawPublicKey,
  readStoredKey,
  sign,
  verify,
} from '../keys.mjs';

/**
 * A stand-in for `security -i` with an in-memory keychain of one item. It understands the
 * commands keys.mjs sends, records them, and answers as `security` does.
 */
function fakeSecurity(stored = null) {
  const keychain = { value: stored, commands: [] };
  keychain.run = (commands) => {
    assert.equal(commands.length, 1, 'one command at a time, so the status is that command\'s');
    const command = commands[0];
    keychain.commands.push(command);
    const item = `-s ${KEYCHAIN_SERVICE} -a ${KEYCHAIN_ACCOUNT}`;
    if (command === `find-generic-password ${item}`) {
      return keychain.value ? { status: 0, stdout: 'keychain: "login.keychain-db"\n', stderr: '' } : { status: 44, stdout: '', stderr: 'not found' };
    }
    if (command === `find-generic-password ${item} -w`) {
      return keychain.value ? { status: 0, stdout: `${keychain.value}\n`, stderr: '' } : { status: 44, stdout: '', stderr: 'not found' };
    }
    const add = new RegExp(`^add-generic-password ${item} -w (\\S+)$`).exec(command);
    if (add) {
      if (keychain.value) return { status: 45, stdout: '', stderr: 'already exists' };
      keychain.value = add[1];
      return { status: 0, stdout: '', stderr: '' };
    }
    throw new Error(`Unexpected command: ${command}`);
  };
  return keychain;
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

describe('the keychain', () => {
  test('generate stores a new key with the agreed service and account, and returns its public key', () => {
    const keychain = fakeSecurity();
    const raw = generate(keychain.run);
    assert.ok(keychain.value);
    assert.equal(rawPublicKey(privateKeyFrom(keychain.value)), raw);
    assert.equal(keychain.commands[1], `add-generic-password -s ${KEYCHAIN_SERVICE} -a ${KEYCHAIN_ACCOUNT} -w ${keychain.value}`);
  });

  test('generate refuses when a key is already there, and changes nothing', () => {
    const existing = generateKeyPair().privateKey;
    const keychain = fakeSecurity(existing);
    assert.throws(() => generate(keychain.run), /already has/);
    assert.equal(keychain.value, existing);
    assert.ok(keychain.commands.every((command) => !command.startsWith('add-generic-password')));
  });

  test('public reads the stored key and prints only the public half', () => {
    const { privateKey, publicKey: raw } = generateKeyPair();
    assert.equal(publicKey(fakeSecurity(privateKey).run), raw);
  });

  test('reading a key that isn\'t there says how to make one', () => {
    assert.throws(() => readStoredKey(fakeSecurity().run), /node tools\/keys.mjs generate/);
  });
});
