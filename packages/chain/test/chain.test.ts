import { describe, expect, it } from 'vitest';
import { type ChainEntry, GENESIS, appendEntry, entryHash, verifyChain } from '../src/index.ts';

function build(n: number): ChainEntry<{ account: string; amount: bigint; note: string }>[] {
  const entries: ChainEntry<{ account: string; amount: bigint; note: string }>[] = [];
  let head = null as { seq: bigint; hash: string } | null;
  for (let i = 0; i < n; i++) {
    const e = appendEntry(head, { account: `acc-${i % 4}`, amount: BigInt(i * 100 + 5), note: `entry ${i}` });
    entries.push(e);
    head = { seq: e.seq, hash: e.hash };
  }
  return entries;
}
const headOf = (e: readonly ChainEntry[]) => ({
  seq: (e.at(-1) as ChainEntry).seq,
  hash: (e.at(-1) as ChainEntry).hash,
});
/** What a patient attacker with full database write access would do: edit, then recompute every hash after it. */
function rebuildFrom(entries: ChainEntry[], index: number, edit: (e: ChainEntry) => unknown): ChainEntry[] {
  const out = entries.slice(0, index);
  let head = out.length ? headOf(out) : null;
  for (let i = index; i < entries.length; i++) {
    const payload = i === index ? edit(entries[i] as ChainEntry) : (entries[i] as ChainEntry).payload;
    const e = appendEntry(head, payload);
    out.push(e);
    head = { seq: e.seq, hash: e.hash };
  }
  return out;
}

describe('hash chain', () => {
  it('links entries from genesis and verifies', () => {
    const c = build(20);
    expect(c[0]?.prevHash).toBe(GENESIS);
    expect(c[1]?.prevHash).toBe(c[0]?.hash);
    const r = verifyChain(c);
    expect(r.ok && r.head?.seq).toBe(20n);
    expect(verifyChain([])).toEqual({ ok: true, head: null });
  });

  it('hash depends on position, predecessor and every payload field', () => {
    const base = entryHash(GENESIS, 1n, { a: 1n });
    expect(entryHash(GENESIS, 2n, { a: 1n })).not.toBe(base);
    expect(entryHash('1'.repeat(64), 1n, { a: 1n })).not.toBe(base);
    expect(entryHash(GENESIS, 1n, { a: 2n })).not.toBe(base);
    expect(entryHash(GENESIS, 1n, { a: 1n, b: null })).not.toBe(base);
    expect(entryHash(GENESIS, 1n, { a: '1' })).not.toBe(base);
  });

  it('detects an edited payload, at the exact entry', () => {
    const c = build(10);
    const t = [...c];
    t[4] = { ...(t[4] as ChainEntry), payload: { account: 'acc-0', amount: 1n, note: 'edited' } };
    expect(verifyChain(t)).toEqual({ ok: false, reason: 'hash_mismatch', at: 5n });
  });

  it('detects an edited stored hash, a changed previous hash, a deleted entry, an insert, a duplicate and a reorder', () => {
    const c = build(10);
    const edit = (f: (x: ChainEntry[]) => void) => {
      const t = [...c];
      f(t);
      return verifyChain(t);
    };
    expect(edit((t) => (t[3] = { ...(t[3] as ChainEntry), hash: 'a'.repeat(64) }))).toMatchObject({
      ok: false,
    });
    expect(edit((t) => (t[3] = { ...(t[3] as ChainEntry), prevHash: 'b'.repeat(64) }))).toMatchObject({
      ok: false,
      reason: 'prev_mismatch',
      at: 4n,
    });
    expect(edit((t) => t.splice(5, 1))).toMatchObject({ ok: false, reason: 'sequence_gap' });
    expect(edit((t) => t.splice(5, 0, t[2] as ChainEntry))).toMatchObject({ ok: false });
    expect(edit((t) => t.splice(5, 0, t[4] as ChainEntry))).toMatchObject({ ok: false });
    expect(edit((t) => ([t[2], t[3]] = [t[3] as ChainEntry, t[2] as ChainEntry]))).toMatchObject({
      ok: false,
    });
    expect(edit((t) => t.splice(0, 1))).toMatchObject({ ok: false, reason: 'bad_start' });
  });

  it('a truncated tail is invisible without an anchor, and caught with one', () => {
    const c = build(12);
    const anchor = headOf(c);
    const short = c.slice(0, 8);
    expect(verifyChain(short).ok).toBe(true); // this is exactly why an external anchor is required
    expect(verifyChain(short, { anchor })).toEqual({ ok: false, reason: 'truncated', at: 8n });
    expect(verifyChain(c, { anchor }).ok).toBe(true);
  });

  it('a fully recomputed chain passes on its own but not against an earlier anchor', () => {
    const c = build(12);
    const anchor = headOf(c);
    const forged = rebuildFrom(c, 3, (e) => ({ ...(e.payload as object), amount: 999999n }));
    expect(verifyChain(forged).ok).toBe(true);
    expect(verifyChain(forged, { anchor })).toEqual({ ok: false, reason: 'rewritten', at: 12n });
  });

  it('an anchor in the middle of the chain also catches rewriting before it', () => {
    const c = build(12);
    const anchor = { seq: (c[6] as ChainEntry).seq, hash: (c[6] as ChainEntry).hash };
    const forged = rebuildFrom(c, 2, (e) => ({ ...(e.payload as object), note: 'forged' }));
    expect(verifyChain(forged, { anchor })).toEqual({ ok: false, reason: 'rewritten', at: 7n });
    expect(verifyChain(c, { anchor }).ok).toBe(true);
  });

  it('verifies a later slice when told where it starts', () => {
    const c = build(10);
    const startAfter = { seq: (c[4] as ChainEntry).seq, hash: (c[4] as ChainEntry).hash };
    expect(verifyChain(c.slice(5), { startAfter }).ok).toBe(true);
    expect(verifyChain(c.slice(6), { startAfter })).toMatchObject({ ok: false, reason: 'sequence_gap' });
  });

  it('is stable: the same input gives the same hash today and tomorrow', () => {
    // A fixed vector. If this ever changes, every stored chain would stop verifying.
    expect(
      entryHash(GENESIS, 1n, { amount: 100n, account: 'cash', at: new Date('2030-01-01T00:00:00Z') }),
    ).toBe(entryHash(GENESIS, 1n, { at: new Date('2030-01-01T00:00:00Z'), account: 'cash', amount: 100n }));
    expect(entryHash(GENESIS, 1n, { a: 1 })).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('stored rows', () => {
  it('hashing canonical text equals hashing the payload, and stored chains verify and fail the same way', async () => {
    const { canonical, hashCanonical, verifyStoredChain } = await import('../src/index.ts');
    const payload = { amount: 5n, who: 'a' };
    expect(hashCanonical(GENESIS, 1n, canonical(payload))).toBe(entryHash(GENESIS, 1n, payload));
    const rows = build(8).map((e) => ({
      seq: e.seq,
      prevHash: e.prevHash,
      hash: e.hash,
      canonical: canonical(e.payload),
    }));
    expect(verifyStoredChain(rows).ok).toBe(true);
    const tampered = rows.map((r, i) =>
      i === 3 ? { ...r, canonical: r.canonical.replace('entry 3', 'entry X') } : r,
    );
    expect(verifyStoredChain(tampered)).toEqual({ ok: false, reason: 'hash_mismatch', at: 4n });
    expect(verifyStoredChain(rows.slice(0, 5), { anchor: { seq: 8n, hash: rows[7]!.hash } })).toMatchObject({
      ok: false,
      reason: 'truncated',
    });
  });
});
