#!/usr/bin/env node
/**
 * The plugin index's signing key: an Ed25519 key pair. The private key lives in this Mac's login
 * keychain (service "brinkbar-plugin-index", account "cynaptic-tech"), as PKCS #8 DER in base64;
 * publishing signs index.json with it. Brink holds the public key and refuses an index whose
 * signature doesn't verify.
 *
 * Usage:
 *   node tools/keys.mjs generate   makes the key pair and stores the private key in the keychain;
 *                                  refuses if the keychain already has one
 *   node tools/keys.mjs public     prints the public key: base64 of its raw 32 bytes, what
 *                                  CryptoKit's Curve25519.Signing.PublicKey(rawRepresentation:) takes
 *
 * Neither prints anything secret. Back the private key up (as the Sparkle key is): losing it
 * means a new key and a Brink update before the index can change again.
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const KEYCHAIN_SERVICE = 'brinkbar-plugin-index';
export const KEYCHAIN_ACCOUNT = 'cynaptic-tech';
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
  const key = crypto.createPrivateKey({ key: Buffer.from(stored.trim(), 'base64'), format: 'der', type: 'pkcs8' });
  if (key.asymmetricKeyType !== 'ed25519') throw new Error(`The stored key is ${key.asymmetricKeyType}, not Ed25519.`);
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

// MARK: - The keychain

/**
 * Runs `security` with commands on its standard input (`security -i`), so that a key never
 * appears in a process's arguments, where other processes could read it. Returns
 * `{ status, stdout, stderr }`.
 */
export function runSecurity(commands) {
  const result = spawnSync('/usr/bin/security', ['-i'], { input: `${commands.join('\n')}\n`, encoding: 'utf8' });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

const itemOptions = `-s ${KEYCHAIN_SERVICE} -a ${KEYCHAIN_ACCOUNT}`;

/** Whether the keychain has the private key. */
export function hasStoredKey(security = runSecurity) {
  return security([`find-generic-password ${itemOptions}`]).status === 0;
}

/** The stored private key (PKCS #8 DER, base64). Throws if there's none. */
export function readStoredKey(security = runSecurity) {
  const result = security([`find-generic-password ${itemOptions} -w`]);
  const value = result.stdout.trim();
  if (result.status !== 0 || value === '') {
    throw new Error(`The keychain has no "${KEYCHAIN_SERVICE}" key for "${KEYCHAIN_ACCOUNT}". Run: node tools/keys.mjs generate`);
  }
  return value;
}

/**
 * Makes a key pair and stores the private key in the keychain. Refuses if a key is already
 * there: replacing it would lock out every Brink that has the old public key. Returns the
 * public key (raw, base64).
 */
export function generate(security = runSecurity) {
  if (hasStoredKey(security)) {
    throw new Error(`The keychain already has a "${KEYCHAIN_SERVICE}" key; nothing was changed. ` +
      'Replacing it would need a Brink update with the new public key, so it has to be removed by hand first.');
  }
  const { privateKey, publicKey } = generateKeyPair();
  // `security -i` splits a command at white space; base64 has none.
  const result = security([`add-generic-password ${itemOptions} -w ${privateKey}`]);
  if (result.status !== 0) {
    throw new Error(`security couldn't store the key (status ${result.status}): ${result.stderr.trim()}`);
  }
  // Read it back, so a key that didn't land isn't reported as made.
  if (rawPublicKey(privateKeyFrom(readStoredKey(security))) !== publicKey) {
    throw new Error('The key read back from the keychain isn\'t the one just made.');
  }
  return publicKey;
}

/** The stored key's public key (raw, base64). */
export function publicKey(security = runSecurity) {
  return rawPublicKey(privateKeyFrom(readStoredKey(security)));
}

// MARK: - Command line

function main(args) {
  const [command, ...rest] = args;
  if (rest.length > 0 || !['generate', 'public'].includes(command)) {
    console.error('Usage: node tools/keys.mjs generate | public');
    return 2;
  }
  try {
    if (command === 'generate') {
      const key = generate();
      console.log('Made the plugin index signing key and stored it in the login keychain ' +
        `("${KEYCHAIN_SERVICE}", account "${KEYCHAIN_ACCOUNT}").`);
      console.log(`Public key (for Brink): ${key}`);
      console.log('Back up the private key now, as the Sparkle key is; Keychain Access can show it.');
    } else {
      console.log(publicKey());
    }
    return 0;
  } catch (error) {
    console.error(error.message);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
