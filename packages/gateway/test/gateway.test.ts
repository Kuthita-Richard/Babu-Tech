import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair, type JWK } from 'jose';

type KeyLike = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
import { beforeAll, describe, expect, it } from 'vitest';
import { createGatewayVerifier } from '../src/index.ts';

const ISSUER = 'https://acme.cloudflareaccess.com';
const AUD = 'a'.repeat(64);
let signer: { privateKey: KeyLike; kid: string };
let other: { privateKey: KeyLike };
let verify: ReturnType<typeof createGatewayVerifier>;

const now = () => Math.floor(Date.now() / 1000);
async function token(
  claims: Record<string, unknown> = {},
  opts: {
    key?: KeyLike;
    kid?: string;
    alg?: string;
    iss?: string | null;
    aud?: string | string[] | null;
    exp?: number | null;
    iat?: number | null;
    nbf?: number;
  } = {},
) {
  let jwt = new SignJWT({ email: 'Amina@Example.test', ...claims })
    .setProtectedHeader({ alg: opts.alg ?? 'RS256', kid: opts.kid ?? signer.kid })
    .setSubject('subject-1');
  if (opts.iss !== null) jwt = jwt.setIssuer(opts.iss ?? ISSUER);
  if (opts.aud !== null) jwt = jwt.setAudience(opts.aud ?? AUD);
  if (opts.iat !== null) jwt = jwt.setIssuedAt(opts.iat ?? now());
  if (opts.exp !== null) jwt = jwt.setExpirationTime(opts.exp ?? now() + 3600);
  if (opts.nbf !== undefined) jwt = jwt.setNotBefore(opts.nbf);
  return jwt.sign(opts.key ?? signer.privateKey);
}
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'key-1', alg: 'RS256', use: 'sig' } satisfies JWK;
  signer = { privateKey: pair.privateKey, kid: 'key-1' };
  other = { privateKey: (await generateKeyPair('RS256')).privateKey };
  verify = createGatewayVerifier({ issuer: ISSUER, audience: AUD, keys: createLocalJWKSet({ keys: [jwk] }) });
});

describe('a good token', () => {
  it('yields the person, with the email lower-cased and the times as dates', async () => {
    const id = await verify(await token());
    expect(id).toMatchObject({ email: 'amina@example.test', subject: 'subject-1' });
    expect(id!.expiresAt.getTime()).toBeGreaterThan(id!.issuedAt.getTime());
  });
  it('accepts an audience list that contains ours', async () => {
    expect(await verify(await token({}, { aud: ['other-app', AUD] }))).not.toBeNull();
  });
});

describe('every way a token can be wrong is simply "not signed in"', () => {
  it.each([
    ['expired', () => token({}, { exp: now() - 3600, iat: now() - 7200 })],
    ['not valid yet', () => token({}, { nbf: now() + 3600 })],
    ['wrong issuer', () => token({}, { iss: 'https://evil.cloudflareaccess.com' })],
    ['issuer with a trailing slash', () => token({}, { iss: `${ISSUER}/` })],
    ['no issuer', () => token({}, { iss: null })],
    ['wrong audience', () => token({}, { aud: 'b'.repeat(64) })],
    ['no audience', () => token({}, { aud: null })],
    ['no expiry', () => token({}, { exp: null })],
    ['no issued-at', () => token({}, { iat: null })],
    ['signed by a different key', () => token({}, { key: other.privateKey })],
    ['a key id nobody published', () => token({}, { kid: 'unknown-key' })],
    ['no email (a machine token)', () => token({ email: undefined })],
    ['email is not text', () => token({ email: 12345 })],
    ['email is not an address', () => token({ email: 'not an address' })],
    ['an empty email', () => token({ email: '   ' })],
  ])('%s', async (_name, make) => {
    expect(await verify(await make())).toBeNull();
  });

  it('refuses a perfectly valid token that is absurdly large', async () => {
    expect(await verify(await token({ padding: 'x'.repeat(9000) }))).toBeNull();
    expect(await verify(await token({ padding: 'x'.repeat(100) }))).not.toBeNull();
  });

  it('refuses a token whose payload was edited after signing', async () => {
    const [h, p, s] = (await token()).split('.');
    const edited = b64({
      ...JSON.parse(Buffer.from(p!, 'base64url').toString()),
      email: 'owner@example.test',
    });
    expect(await verify(`${h}.${edited}.${s}`)).toBeNull();
  });

  it('refuses "alg: none" (an unsigned token)', async () => {
    const unsigned = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ email: 'owner@example.test', sub: 's', iss: ISSUER, aud: AUD, iat: now(), exp: now() + 3600 })}.`;
    expect(await verify(unsigned)).toBeNull();
    expect(await verify(unsigned.slice(0, -1))).toBeNull();
  });

  it('refuses the algorithm-confusion attack: HS256 signed with the public key as the secret', async () => {
    const pair = await generateKeyPair('RS256', { extractable: true });
    const jwk = { ...(await exportJWK(pair.publicKey)), kid: 'key-1', alg: 'RS256' };
    const confused = createGatewayVerifier({
      issuer: ISSUER,
      audience: AUD,
      keys: createLocalJWKSet({ keys: [jwk] }),
    });
    const secret = new TextEncoder().encode(JSON.stringify(jwk)); // what an attacker could derive from the published key
    const forged = await new SignJWT({ email: 'owner@example.test' })
      .setProtectedHeader({ alg: 'HS256', kid: 'key-1' })
      .setSubject('s')
      .setIssuer(ISSUER)
      .setAudience(AUD)
      .setIssuedAt()
      .setExpirationTime('1h')
      .sign(secret);
    expect(await confused(forged)).toBeNull();
  });

  it('refuses garbage, empty, oversize and badly shaped input without throwing', async () => {
    for (const bad of [
      undefined,
      '',
      'x',
      'a.b',
      'a.b.c',
      '....',
      'Bearer abc',
      '{"alg":"RS256"}',
      'x'.repeat(9000),
      `${'a'.repeat(100)}.${'b'.repeat(100)}.${'c'.repeat(100)}`,
    ])
      expect(await verify(bad as string), String(bad).slice(0, 20)).toBeNull();
  });

  it('treats a key lookup that fails as "not signed in", never "allowed"', async () => {
    const broken = createGatewayVerifier({
      issuer: ISSUER,
      audience: AUD,
      keys: (async () => {
        throw new Error('the key server is down');
      }) as never,
    });
    expect(await broken(await token())).toBeNull();
  });
});
