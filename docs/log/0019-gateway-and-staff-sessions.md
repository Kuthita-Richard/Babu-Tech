# 0019: Gateway token verification and staff sessions

- **Release:** v1.0.11 (snapshot)
- **Area:** `packages/gateway`, `packages/staff`, `db/main/migrations/0004_staff_sessions.sql`
- **Status:** verified (gateway 23 unit tests; staff 14 database tests and 3 cookie tests)

## Summary

How a staff member signs in to the back office. A zero-trust gateway (Cloudflare Access or similar) does the sign-in and second factor and adds a signed identity token to every request. The office API verifies that token, then keeps its own server-side session, which adds what a token alone cannot give: an idle timeout, instant revocation, and a record of when the person last proved who they are.

## Why

The security plan puts a zero-trust gateway in front of the back office and requires short idle timeouts, session revocation when someone is deactivated, and step-up authentication for money movement and access changes. A signed token proves identity but cannot be revoked early and says nothing about activity.

## What changed

| File                            | What it is                                                                                                          |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `packages/gateway/src/index.ts` | `createGatewayVerifier`, `remoteKeys`, `GatewayIdentity`                                                            |
| `0004_staff_sessions.sql`       | `staff_sessions` and the functions `staff_open`, `staff_session`, `staff_mark_reauth`, `staff_end`, `staff_end_all` |
| `packages/staff/src/index.ts`   | `StaffSessions` (open, authenticate, reauthenticate, end, endAllFor), cookie helpers                                |

## How it works

- **Verifying the gateway token.** The verifier checks the signature against the team's published keys, the issuer, the audience (the application's tag), expiry and not-before, pins the algorithms to RS256 and ES256, requires `exp`, `iat` and `sub`, and requires an email. A token with no email (a machine token) is not a person and is refused for staff sessions. Every failure, including a key server that cannot be reached, returns `null`: "not signed in", never "allowed". Tokens over 8 KB are refused.
- **Opening a session.** `staff_open` finds an **active** staff member by the verified email and stores only the SHA-256 of a fresh 256-bit cookie value, the identity provider's subject id, and the time the person last proved themselves (the token's issue time, never later than now). Unknown, deactivated and customer-looking addresses all get the same answer: nothing.
- **Authenticating a request needs both halves.** A valid session cookie **and** a valid gateway token, naming the same person (email and subject). Cookie without token: refused. Token without cookie: refused. If the cookie is valid but the token names someone else, the cookie was stolen: the session is ended on the spot and the caller is told to audit it.
- **Time.** Idle limit 15 minutes, absolute limit 8 hours, and "recent proof" window 5 minutes, all configurable; the database clock decides expiry, not the application.
- **Re-authentication.** Moves the proof time forward only with a gateway token newer than the one on record and issued within the window; it never moves backwards or into the future.
- **Rules inside the database.** A trigger keeps a revoked session revoked, forbids changing whom a session belongs to or when it ends, forbids moving the proof time backwards, and forbids deleting. Nobody has table access; only the office role can call the functions.
- **The cookie** is `__Host-staff` in production (Secure, Path=/, no Domain, so a sibling subdomain cannot plant one), `HttpOnly`, `SameSite=Strict`, base64url values only. Reading a cookie by name refuses duplicates and prefix look-alikes.

## Decisions and alternatives

- **Server-side session on top of the token** rather than trusting the gateway token alone: otherwise a fired employee keeps access until the token expires.
- **Both cookie and token on every request** rather than the session alone: a stolen cookie is useless without the gateway login.
- **Functions on the database clock** (as on the Front side), so a compromised service cannot lengthen a session.
- **Keys fetched, not copied.** Cloudflare rotates its signing keys, so the keys are read from the team's published address and cached by the library.

## Research

- Cloudflare documentation, "Validate JWTs" (developers.cloudflare.com, Access applications): the token arrives in the `Cf-Access-Jwt-Assertion` header (validate the header, not the cookie), is RS256, `iss` is the team domain, `aud` is the application's tag, claims include `email`, `exp`, `iat` and `nbf`, keys are served at `<team domain>/cdn-cgi/access/certs` and rotate. Service tokens have no email. These decided the checks above.
- `jose` (npm) version 6 line: `createRemoteJWKSet`, `jwtVerify` with `issuer`, `audience`, `algorithms`, `requiredClaims`; version 6 no longer exports a `KeyLike` type.

## Problems found and how they were solved

| Symptom                                                              | Cause                                                                                                                                                                                                                  | Fix                                                                                                                                     |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `tsc`: `jose` has no exported member `KeyLike`                       | Removed in jose 6                                                                                                                                                                                                      | Derived the type from `generateKeyPair`'s return type (the test configuration has no DOM types, so `CryptoKey` is not available either) |
| A staff test that backdates a session failed with an integrity error | The new trigger forbids changing when a session ends, which is what the test wanted to simulate                                                                                                                        | Test setup switches triggers off for that one statement (`session_replication_role = replica`), as only a superuser could               |
| Three gateway weakenings survived                                    | HS256 allowed: `jose` itself refuses an HS256 token against an RSA key. Required claims removed: the verifier's own checks catch the missing claims. Token length cap removed: no test used a valid but oversize token | First two are equivalent (defence in depth). Added a test with a genuinely valid 9,000-character token; the weakened code now fails it  |
| Two staff weakenings survived                                        | Re-authentication accepting an older token: the database function refuses it anyway. Skipping the token-shape check: an unknown token is simply not found                                                              | Equivalent; the checks stay as early, cheap refusals                                                                                    |

## Tests and mutation checks

Gateway (23): a good token, an audience list containing ours; expired, not yet valid, wrong or missing issuer (including a trailing slash), wrong or missing audience, missing expiry or issued-at, wrong signing key, unknown key id, no or invalid email, edited payload, `alg: none`, the HS256-with-public-key confusion attack, garbage input, oversize, key lookup failure.

Staff (17): hashed storage; identical answers for unknown, deactivated and customer-looking addresses; both-halves rule; stolen cookie ends the session; subject mismatch; idle, absolute, sign-out and deactivation endings; activity; `endAllFor`; 20 simultaneous opens; re-authentication rules; the database's own refusals; privileges; cookie attributes and parsing.

## How to verify

```
pnpm exec vitest run packages/gateway
pnpm exec vitest run --config vitest.db.config.ts packages/staff
```

## Known gaps and next steps

No real Cloudflare Access application has been configured: the user must create one and supply the team domain and application tag. Break-glass access is not built.
