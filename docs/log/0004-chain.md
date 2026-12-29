# 0004: chain (canonical form, hash chain, Merkle proofs, signing)

- **Release:** v1.0.6
- **Area:** `packages/chain`
- **Status:** verified (28 unit tests; 4 deliberate weakenings, all caught after one test was strengthened)

## Summary

Tamper-evidence primitives: one exact byte form for any value, a hash chain over records, Merkle trees with inclusion proofs, Ed25519 signed checkpoints behind a replaceable signer interface, and keyed hashes for personal data. The audit log and the ledger are both built on it.

## Why

The security plan requires an append-only, tamper-evident audit log and ledger, with anchors an attacker with database access cannot rewrite (security plan section 7). Hashing only works if every machine produces identical bytes for the same record.

## What changed

| File               | What it is                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `src/canonical.ts` | `canonical(value)`: deterministic text form                                                |
| `src/chain.ts`     | `entryHash`, `hashCanonical`, `appendEntry`, `verifyChain`, `verifyStoredChain`, `GENESIS` |
| `src/merkle.ts`    | `merkleRoot`, `inclusionProof`, `verifyInclusion` (RFC 6962 style)                         |
| `src/sign.ts`      | `Signer`, `localSigner`, `signCheckpoint`, `verifyCheckpoint`, `keyedHash`                 |

## How it works

- **Canonical form.** Object keys sorted; no spaces; `bigint`, `Date` and bytes carry a type tag (`{"$":"bigint","v":"5"}`), so the string `"5"`, the number `5` and the bigint `5n` can never produce the same bytes. `undefined`, `NaN`, `Infinity`, cycles, class instances and functions are refused rather than guessed at. A plain object may not use the key `$`, so data cannot imitate a tag. `-0` becomes `0`.
- **Entry hash.** `sha256("co.chain.v1" 0x00 prevHash 0x00 seq 0x00 canonicalText)`. The prefix keeps these hashes distinct from any other SHA-256 use. `hashCanonical` takes already-canonical text so stored rows can be checked without re-serialising.
- **Verification.** Walks entries checking sequence, previous hash and recomputed hash. A chain verifies "on its own" even if an attacker truncated it or rebuilt every hash after an edit; only an **anchor** (a head recorded where the attacker cannot edit: a signed checkpoint, an external timestamp) catches those. `verifyChain(entries, { anchor })` returns `truncated` or `rewritten` accordingly.
- **Merkle.** Leaves hash with prefix `0x00`, inner nodes with `0x01`, tree split at the largest power of two below n (RFC 6962), so an inner node cannot be passed off as a leaf (second-preimage attack).
- **Signer** is an interface so production can use a key in a KMS/HSM the application cannot read; `localSigner` is for tests and development only.
- **`keyedHash`** is HMAC-SHA256 with a purpose label, for identifiers (an ID number, a phone number) that must be matchable but not readable. A bare hash of a phone number is reversible by trying every number.

## Decisions and alternatives

- **Canonicalise ourselves (about 60 lines) vs adopt RFC 8785 JCS.** JCS formats numbers per ECMAScript and has no bigint or date. A purpose-built form that refuses ambiguity was simpler to prove.
- **Anchor outside the database.** The audit database stores signed checkpoints, but the signature key lives outside it; see entry 0007.

## Research

None needed beyond the RFC 6962 construction, which was implemented from its definition and checked by exhaustive proof tests.

## Problems found and how they were solved

| Symptom                                                                      | Cause                                                                                                                                                                                                                | Fix                                                                                                                                      |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| A Merkle test failed: a proof for leaf 5 of 13 verified with claimed size 14 | The test assumed the size parameter commits to the tree. In this construction it only fixes the path shape; the root commits to the tree, and the proof must still hash to that exact root, so nothing can be forged | Test rewritten to assert what is guaranteed: sizes that change the path shape (6, 5, 4) are rejected                                     |
| Deliberate weakening "leaf and node share the same prefix" survived          | The second-preimage test built a fake leaf in a way that never exploited the shared prefix                                                                                                                           | Rewrote it as the real attack: present the concatenated child hashes of the root as a single leaf. The weakened code now fails that test |
| Stored rows needed verifying without re-parsing                              | `verifyChain` took payload objects                                                                                                                                                                                   | Added `hashCanonical` and `verifyStoredChain` for rows kept as canonical text                                                            |

## Tests and mutation checks

28 unit tests: canonical collisions and refusals, tampering at every position (edit, hash edit, delete, insert, duplicate, reorder, truncate, full rebuild), anchors at the end and in the middle, Merkle proofs for every leaf of every size from 1 to 40 plus tampered/truncated/extended proofs, signature and checkpoint behaviour, keyed-hash separation.

Deliberate weakenings tried: hash ignores `seq` (caught); drop the anchor "rewritten" check (caught, 2 tests); leaf and node share a prefix (**survived until the test above was strengthened, then caught**); allow the `$` key (caught).

## How to verify

```
pnpm exec vitest run packages/chain       # Tests 28 passed
```

## Known gaps and next steps

The signer interface has no KMS implementation yet. Checkpoint scheduling lives in the audit package (entry 0007).
