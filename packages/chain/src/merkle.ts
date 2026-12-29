import { createHash } from 'node:crypto';

/**
 * Merkle tree as in RFC 6962 (Certificate Transparency): leaves and inner nodes are hashed with different prefixes,
 * so an inner node can never be passed off as a leaf (a second-preimage attack).
 */
const h = (...parts: Buffer[]) => {
  const hash = createHash('sha256');
  for (const p of parts) hash.update(p);
  return hash.digest();
};
const LEAF = Buffer.from([0]);
const NODE = Buffer.from([1]);
const leafHash = (hex: string) => h(LEAF, Buffer.from(hex, 'hex'));

/** The largest power of two strictly less than n (n >= 2). */
const split = (n: number) => 2 ** Math.floor(Math.log2(n - 1));

function tree(leaves: readonly Buffer[]): Buffer {
  if (leaves.length === 1) return leaves[0] as Buffer;
  const k = split(leaves.length);
  return h(NODE, tree(leaves.slice(0, k)), tree(leaves.slice(k)));
}

export const EMPTY_ROOT = createHash('sha256').update('').digest('hex');

/** Root over entry hashes (hex). An empty list has a fixed, distinct root. */
export function merkleRoot(entryHashes: readonly string[]): string {
  if (entryHashes.length === 0) return EMPTY_ROOT;
  return tree(entryHashes.map(leafHash)).toString('hex');
}

/** The sibling hashes needed to prove one entry is inside the root without revealing the others. */
export function inclusionProof(entryHashes: readonly string[], index: number): string[] {
  if (index < 0 || index >= entryHashes.length) throw new RangeError('index out of range');
  const walk = (leaves: readonly Buffer[], i: number): Buffer[] => {
    if (leaves.length === 1) return [];
    const k = split(leaves.length);
    return i < k
      ? [...walk(leaves.slice(0, k), i), tree(leaves.slice(k))]
      : [...walk(leaves.slice(k), i - k), tree(leaves.slice(0, k))];
  };
  return walk(entryHashes.map(leafHash), index).map((b) => b.toString('hex'));
}

export function verifyInclusion(
  entryHash: string,
  index: number,
  size: number,
  proof: readonly string[],
  root: string,
): boolean {
  if (index < 0 || index >= size) return false;
  const climb = (i: number, n: number, node: Buffer, siblings: readonly string[]): Buffer | null => {
    if (n === 1) return siblings.length === 0 ? node : null;
    if (siblings.length === 0) return null;
    const k = split(n);
    const last = siblings[siblings.length - 1] as string;
    const rest = siblings.slice(0, -1);
    const sibling = Buffer.from(last, 'hex');
    if (i < k) {
      const left = climb(i, k, node, rest);
      return left && h(NODE, left, sibling);
    }
    const right = climb(i - k, n - k, node, rest);
    return right && h(NODE, sibling, right);
  };
  const computed = climb(index, size, leafHash(entryHash), proof);
  return computed !== null && computed.toString('hex') === root;
}
