import { createHash } from 'node:crypto';
import { canonical } from './canonical.ts';

/** The "previous hash" of the first entry. */
export const GENESIS = '0'.repeat(64);

export interface ChainEntry<P = unknown> {
  readonly seq: bigint;
  readonly prevHash: string;
  readonly hash: string;
  readonly payload: P;
}

export interface ChainHead {
  readonly seq: bigint;
  readonly hash: string;
}

const sha256hex = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');

/**
 * The hash covers the position, the previous hash and every field of the payload. Changing, removing, adding or
 * reordering any entry changes every hash after it. The prefix keeps these hashes from being confused with any other use of SHA-256.
 */
export function entryHash(prevHash: string, seq: bigint, payload: unknown): string {
  return hashCanonical(prevHash, seq, canonical(payload));
}

/** The same hash from text that is already in canonical form, which is how a stored row is checked: no re-serialising. */
export function hashCanonical(prevHash: string, seq: bigint, canonicalText: string): string {
  return sha256hex(`co.chain.v1\0${prevHash}\0${seq.toString()}\0${canonicalText}`);
}

export function appendEntry<P>(head: ChainHead | null, payload: P): ChainEntry<P> {
  const seq = head ? head.seq + 1n : 1n;
  const prevHash = head ? head.hash : GENESIS;
  return { seq, prevHash, hash: entryHash(prevHash, seq, payload), payload };
}

export type ChainFailure =
  | { ok: false; reason: 'bad_start'; at: bigint }
  | { ok: false; reason: 'sequence_gap'; at: bigint }
  | { ok: false; reason: 'prev_mismatch'; at: bigint }
  | { ok: false; reason: 'hash_mismatch'; at: bigint }
  | { ok: false; reason: 'truncated'; at: bigint }
  | { ok: false; reason: 'rewritten'; at: bigint };

export type ChainResult = { ok: true; head: ChainHead | null } | ChainFailure;

/**
 * Checks every entry in order. `anchor` is a head recorded somewhere an attacker with database access cannot edit
 * (a signed checkpoint, an external timestamp). Without it a person who rewrites the whole chain consistently goes
 * unnoticed; with it, a rebuilt or shortened chain is caught.
 */
export function verifyChain(
  entries: readonly ChainEntry[],
  options: { startAfter?: ChainHead | null; anchor?: ChainHead | null } = {},
): ChainResult {
  return verifyWith(entries, (e) => entryHash(e.prevHash, e.seq, e.payload), options);
}

/** A row as stored: the exact canonical text that was hashed. */
export interface StoredEntry {
  readonly seq: bigint;
  readonly prevHash: string;
  readonly hash: string;
  readonly canonical: string;
}

/** Verifies rows read back from a database without parsing or re-serialising anything. */
export function verifyStoredChain(
  entries: readonly StoredEntry[],
  options: { startAfter?: ChainHead | null; anchor?: ChainHead | null } = {},
): ChainResult {
  return verifyWith(entries, (e) => hashCanonical(e.prevHash, e.seq, e.canonical), options);
}

function verifyWith<E extends { seq: bigint; prevHash: string; hash: string }>(
  entries: readonly E[],
  recompute: (entry: E) => string,
  options: { startAfter?: ChainHead | null; anchor?: ChainHead | null },
): ChainResult {
  let prev: ChainHead | null = options.startAfter ?? null;
  for (const entry of entries) {
    const expectedSeq = prev ? prev.seq + 1n : 1n;
    if (!prev && entry.seq !== 1n) return { ok: false, reason: 'bad_start', at: entry.seq };
    if (entry.seq !== expectedSeq) return { ok: false, reason: 'sequence_gap', at: entry.seq };
    if (entry.prevHash !== (prev ? prev.hash : GENESIS))
      return { ok: false, reason: 'prev_mismatch', at: entry.seq };
    if (recompute(entry) !== entry.hash) return { ok: false, reason: 'hash_mismatch', at: entry.seq };
    prev = { seq: entry.seq, hash: entry.hash };
  }
  const anchor = options.anchor;
  if (anchor) {
    if (!prev || prev.seq < anchor.seq) return { ok: false, reason: 'truncated', at: prev?.seq ?? 0n };
    const atAnchor = entries.find((e) => e.seq === anchor.seq);
    if (atAnchor && atAnchor.hash !== anchor.hash) return { ok: false, reason: 'rewritten', at: anchor.seq };
    if (!atAnchor && prev.seq === anchor.seq && prev.hash !== anchor.hash)
      return { ok: false, reason: 'rewritten', at: anchor.seq };
  }
  return { ok: true, head: prev };
}
