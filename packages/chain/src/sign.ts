import {
  createHmac,
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from 'node:crypto';
import { canonical } from './canonical.ts';

/**
 * Signing is behind an interface so production can use a key held in a KMS or HSM that the application server cannot
 * read. The local signer below exists for development and tests only.
 */
export interface Signer {
  readonly keyId: string;
  sign(message: Uint8Array): Promise<Uint8Array>;
}

export function generateSigningKeys(): { publicKeyPem: string; privateKeyPem: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

export function localSigner(keyId: string, privateKeyPem: string): Signer {
  const key = createPrivateKey(privateKeyPem);
  return { keyId, sign: async (message) => sign(null, message, key) };
}

export function verifySignature(publicKeyPem: string, message: Uint8Array, signature: Uint8Array): boolean {
  try {
    return verify(null, message, createPublicKey(publicKeyPem), signature);
  } catch {
    return false;
  }
}

export interface Checkpoint {
  fromSeq: bigint;
  toSeq: bigint;
  root: string;
  headHash: string;
  createdAt: Date;
}

/** The exact bytes that get signed: the checkpoint in canonical form, with a purpose prefix. */
export const checkpointBytes = (c: Checkpoint): Buffer =>
  Buffer.from(`co.checkpoint.v1\0${canonical(c)}`, 'utf8');

export async function signCheckpoint(signer: Signer, c: Checkpoint) {
  return {
    checkpoint: c,
    keyId: signer.keyId,
    signature: Buffer.from(await signer.sign(checkpointBytes(c))),
  };
}

export const verifyCheckpoint = (publicKeyPem: string, c: Checkpoint, signature: Uint8Array): boolean =>
  verifySignature(publicKeyPem, checkpointBytes(c), signature);

/**
 * A keyed hash for personal data that must be matchable but not readable (an ID number, a phone number): the same input
 * gives the same output only for someone holding the key. A plain hash of a phone number can be reversed by trying every number.
 */
export function keyedHash(key: Uint8Array, purpose: string, ...parts: string[]): string {
  if (key.length < 32) throw new Error('keyed hash needs at least 32 bytes of key');
  return createHmac('sha256', key)
    .update(`${purpose}\0${parts.join('\0')}`)
    .digest('hex');
}
