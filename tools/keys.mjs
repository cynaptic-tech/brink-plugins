#!/usr/bin/env node
/**
 * The plugin index's signing key: an Ed25519 key pair. The private key, PKCS #8 DER in base64, is
 * never stored here: publishing asks for it at a prompt that doesn't show it (askForKey). Brink holds the public key and refuses an index whose
 * signature doesn't verify.
 *
 * Usage:
 *   node tools/keys.mjs generate <file>   makes a key pair, writes the private key to <file> (a new
 *                                         file only you can read, outside this repository) and
 *                                         prints the public key. Keep the file's contents somewhere
 *                                         safe, then delete it.
 *   node tools/keys.mjs check             asks for the private key (or reads it from standard input)
 *                                         and says whether its public key is the one Brink holds
 *
 * Neither prints anything secret. Losing the private key means a new key and a Brink update before
 * the index can change again.
 */
import crypto from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The public key Brink holds (raw, base64). Publishing signs only with the private key that matches it. */
export const PUBLIC_KEY = 'Dia83/PR02rcDFgXMl7J7smfJwPnk1xpD1qXoklK9hs=';

// MARK: - Keys

/** A new key pair: the private key as PKCS #8 DER in base64, and the public key's raw bytes in base64. */
export function generateKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  return {
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    publicKey: rawPublicKey(publicKey),
  };
}

/** A private key from its stored form (PKCS #8 DER in base64). */
export function privateKeyFrom(stored) {
  let key;
  try {
    key = crypto.createPrivateKey({ key: Buffer.from(stored.trim(), 'base64'), format: 'der', type: 'pkcs8' });
  } catch {
    throw new Error('That isn\'t a private key: it should be PKCS #8 DER in base64, as tools/keys.mjs generate writes it.');
  }
  if (key.asymmetricKeyType !== 'ed25519') throw new Error(`The key is ${key.asymmetricKeyType}, not Ed25519.`);
  return key;
}

/** A public key's raw 32 bytes in base64 (from a private or public `KeyObject`). */
export function rawPublicKey(key) {
  const publicKey = key.type === 'private' ? crypto.createPublicKey(key) : key;
  const raw = Buffer.from(publicKey.export({ format: 'jwk' }).x, 'base64url');
  if (raw.length !== 32) throw new Error('An Ed25519 public key is 32 bytes.');
  return raw.toString('base64');
}

/** A public key from its raw bytes in base64, for checking signatures (tests, and publishing's own check). */
export function publicKeyFromRaw(base64) {
  const x = Buffer.from(base64, 'base64').toString('base64url');
  return crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' });
}

/** An Ed25519 signature of `data`, in base64. */
export function sign(data, privateKey) {
  return crypto.sign(null, Buffer.from(data), privateKey).toString('base64');
}

/** Whether `signature` (base64) is the public key's signature of `data`. */
export function verify(data, signature, publicKey) {
  return crypto.verify(null, Buffer.from(data), publicKey, Buffer.from(signature, 'base64'));
}

// MARK: - Asking for the key

/**
 * The private key, pasted at a prompt (written to `output`) that doesn't show what's typed, or all
 * of `input` when it isn't a terminal (a pipe, for automation). Rejects on ⌃C or an empty answer.
 */
export async function askForKey(question, { input = process.stdin, output = process.stderr } = {}) {
  if (!input.isTTY) {
    let text = '';
    for await (const chunk of input) text += chunk;
    if (text.trim() === '') throw new Error('No key was given.');
    return text.trim();
  }
  output.write(question);
  input.setRawMode(true);
  input.setEncoding('utf8');
  try {
    return await new Promise((resolve, reject) => {
      let typed = '';
      const finish = (error) => {
        input.off('data', onData);
        if (error) reject(error);
        else if (typed.trim() === '') reject(new Error('No key was given.'));
        else resolve(typed.trim());
      };
      const onData = (chunk) => {
        for (const character of chunk) {
          if (character === '\r' || character === '\n') return finish();
          if (character === '\u0003') return finish(new Error('Cancelled.'));
          if (character === '\u007f' || character === '\b') typed = typed.slice(0, -1);
          else typed += character;
        }
      };
      input.on('data', onData);
      input.resume();
    });
  } finally {
    input.setRawMode(false);
    input.pause();
    output.write('\n');
  }
}

/** The pasted key's public key (raw, base64), and whether it's `publicKey`. */
export function check(stored, publicKey = PUBLIC_KEY) {
  const raw = rawPublicKey(privateKeyFrom(stored));
  return { publicKey: raw, matches: raw === publicKey };
}

// MARK: - Making a key

/**
 * Makes a key pair and writes the private key to `file`, which must not exist yet, readable only
 * by this user. Returns the public key (raw, base64).
 */
export function generate(file) {
  // Not inside the repository, where a stray `git add` would commit it.
  const relative = path.relative(repoRoot, path.resolve(file));
  const outside = relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
  if (!outside) {
    throw new Error(`${file} is inside the repository, where it could be committed. Write it somewhere else; nothing was written.`);
  }
  const { privateKey, publicKey } = generateKeyPair();
  try {
    writeFileSync(file, `${privateKey}\n`, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`${file} already exists; nothing was written.`);
    throw error;
  }
  return publicKey;
}

// MARK: - Command line

async function main(args) {
  const [command, ...rest] = args;
  if (!((command === 'generate' && rest.length === 1) || (command === 'check' && rest.length === 0))) {
    console.error('Usage: node tools/keys.mjs generate <file> | check');
    return 2;
  }
  try {
    if (command === 'generate') {
      const key = generate(rest[0]);
      console.log(`Made a plugin index signing key and wrote its private key to ${rest[0]}.`);
      console.log(`Public key (PUBLIC_KEY here, PluginIndexSource.brinkbar in Brink): ${key}`);
      console.log('Keep the private key somewhere safe, then delete the file.');
      return 0;
    }
    const { publicKey, matches } = check(await askForKey('Plugin index private key (not shown): '));
    if (matches) {
      console.log(`It's the key Brink holds (public key ${publicKey}).`);
      return 0;
    }
    console.log(`Its public key is ${publicKey}, not the one Brink holds (${PUBLIC_KEY}).`);
    return 1;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
