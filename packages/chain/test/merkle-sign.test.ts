import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_ROOT,
  checkpointBytes,
  generateSigningKeys,
  inclusionProof,
  keyedHash,
  localSigner,
  merkleRoot,
  signCheckpoint,
  verifyCheckpoint,
  verifyInclusion,
  verifySignature,
} from '../src/index.ts';

const leaves = (n: number) =>
  Array.from({ length: n }, (_, i) => createHash('sha256').update(`leaf-${i}`).digest('hex'));

describe('merkle tree', () => {
  it('has distinct roots for empty, one, and ordered lists', () => {
    expect(merkleRoot([])).toBe(EMPTY_ROOT);
    const [a, b, c] = leaves(3) as [string, string, string];
    const roots = new Set([
      merkleRoot([a]),
      merkleRoot([a, b]),
      merkleRoot([b, a]),
      merkleRoot([a, b, c]),
      merkleRoot([a, a]),
    ]);
    expect(roots.size).toBe(5);
  });

  it('proves every leaf of every tree size from 1 to 40', () => {
    for (let n = 1; n <= 40; n++) {
      const ls = leaves(n);
      const root = merkleRoot(ls);
      for (let i = 0; i < n; i++)
        expect(verifyInclusion(ls[i] as string, i, n, inclusionProof(ls, i), root), `n=${n} i=${i}`).toBe(
          true,
        );
    }
  });

  it('rejects wrong leaf, index, size, root and tampered or truncated or extended proofs', () => {
    const ls = leaves(13);
    const root = merkleRoot(ls);
    const proof = inclusionProof(ls, 5);
    const ok = (leaf: string, i: number, n: number, p: readonly string[], r: string) =>
      verifyInclusion(leaf, i, n, p, r);
    expect(ok(ls[5] as string, 5, 13, proof, root)).toBe(true);
    expect(ok(ls[6] as string, 5, 13, proof, root)).toBe(false);
    expect(ok(ls[5] as string, 4, 13, proof, root)).toBe(false);
    // The claimed size only fixes the shape of the path; the root is what commits to the tree. Sizes that change the shape fail:
    expect(ok(ls[5] as string, 5, 6, proof, root)).toBe(false);
    expect(ok(ls[5] as string, 5, 5, proof, root)).toBe(false);
    expect(ok(ls[5] as string, 5, 4, proof, root)).toBe(false);
    expect(ok(ls[5] as string, 5, 13, proof, merkleRoot(leaves(14)))).toBe(false);
    expect(ok(ls[5] as string, 5, 13, [...proof.slice(0, -1)], root)).toBe(false);
    expect(ok(ls[5] as string, 5, 13, [...proof, proof[0] as string], root)).toBe(false);
    expect(
      ok(ls[5] as string, 5, 13, [(proof[0] as string).replace(/^./, '0'), ...proof.slice(1)], root),
    ).toBe(false);
    expect(ok(ls[5] as string, -1, 13, proof, root)).toBe(false);
    expect(ok(ls[5] as string, 13, 13, proof, root)).toBe(false);
    expect(() => inclusionProof(ls, 13)).toThrow(RangeError);
  });

  it('resists second-preimage: an inner node cannot be presented as a leaf', () => {
    const [a, b] = leaves(2) as [string, string];
    const root2 = merkleRoot([a, b]);
    // The attacker offers ONE "leaf" made of the two child hashes of the real root, hoping it hashes to the same root.
    const child = (x: string) =>
      createHash('sha256')
        .update(Buffer.concat([Buffer.from([0]), Buffer.from(x, 'hex')]))
        .digest('hex');
    const forgedLeaf = child(a) + child(b);
    expect(merkleRoot([forgedLeaf])).not.toBe(root2);
    expect(merkleRoot([a, b, a])).not.toBe(merkleRoot([a, b]));
  });
});

describe('signed checkpoints', () => {
  const cp = {
    fromSeq: 1n,
    toSeq: 40n,
    root: merkleRoot(leaves(40)),
    headHash: 'ab'.repeat(32),
    createdAt: new Date('2030-01-02T00:00:00Z'),
  };

  it('verifies with the right key and fails for any change or another key', async () => {
    const keys = generateSigningKeys();
    const other = generateSigningKeys();
    const signed = await signCheckpoint(localSigner('k1', keys.privateKeyPem), cp);
    expect(signed.keyId).toBe('k1');
    expect(verifyCheckpoint(keys.publicKeyPem, cp, signed.signature)).toBe(true);
    expect(verifyCheckpoint(other.publicKeyPem, cp, signed.signature)).toBe(false);
    for (const changed of [
      { ...cp, toSeq: 41n },
      { ...cp, fromSeq: 2n },
      { ...cp, root: 'cd'.repeat(32) },
      { ...cp, headHash: 'ef'.repeat(32) },
      { ...cp, createdAt: new Date('2030-01-02T00:00:01Z') },
    ])
      expect(verifyCheckpoint(keys.publicKeyPem, changed, signed.signature)).toBe(false);
    const flipped = Buffer.from(signed.signature);
    flipped[0] = (flipped[0] as number) ^ 1;
    expect(verifyCheckpoint(keys.publicKeyPem, cp, flipped)).toBe(false);
  });

  it('does not let a checkpoint signature be reused as a signature on something else', async () => {
    const keys = generateSigningKeys();
    const signed = await signCheckpoint(localSigner('k', keys.privateKeyPem), cp);
    expect(verifySignature(keys.publicKeyPem, Buffer.from('anything else'), signed.signature)).toBe(false);
    expect(checkpointBytes(cp).toString()).toContain('co.checkpoint.v1');
  });

  it('returns false, not an exception, for garbage keys and signatures', () => {
    expect(verifySignature('not a key', Buffer.from('x'), Buffer.alloc(64))).toBe(false);
    const keys = generateSigningKeys();
    expect(verifySignature(keys.publicKeyPem, Buffer.from('x'), Buffer.alloc(3))).toBe(false);
  });
});

describe('keyed hashes for personal data', () => {
  const key = Buffer.alloc(32, 5);
  it('matches only with the same key, purpose and parts', () => {
    const a = keyedHash(key, 'national-id', '12345678');
    expect(keyedHash(key, 'national-id', '12345678')).toBe(a);
    expect(keyedHash(Buffer.alloc(32, 6), 'national-id', '12345678')).not.toBe(a);
    expect(keyedHash(key, 'phone', '12345678')).not.toBe(a);
    expect(keyedHash(key, 'national-id', '12345679')).not.toBe(a);
  });
  it('cannot be forged by moving a boundary between parts', () => {
    expect(keyedHash(key, 'p', 'ab', 'c')).not.toBe(keyedHash(key, 'p', 'a', 'bc'));
  });
  it('refuses a short key', () => {
    expect(() => keyedHash(Buffer.alloc(16), 'p', 'x')).toThrow();
  });
});
