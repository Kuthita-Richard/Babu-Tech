import { createHash, randomBytes } from 'node:crypto';
import type pg from 'pg';
import type { GatewayIdentity } from '@co/gateway';

/** Staff sessions on top of the Main database functions. The gateway identifies; this keeps the back office's own record. */

export interface StaffSession {
  sessionId: string;
  staffId: string;
  email: string;
  subject: string;
  reauthAt: Date;
}

export interface StaffSessionOptions {
  /** A session ends after this long unused. */
  idleSeconds?: number;
  /** A session ends this long after opening whatever happens. */
  absoluteSeconds?: number;
  /** How recent the last gateway sign-in must be for sensitive actions. */
  reauthWindowSeconds?: number;
  now?: () => Date;
}

export type Authentication =
  | { kind: 'ok'; session: StaffSession }
  | { kind: 'none' }
  /** The cookie is valid but the gateway token names someone else: a stolen cookie. The session has been ended. */
  | { kind: 'mismatch'; staffId: string; sessionId: string };

const hash = (token: string) => createHash('sha256').update(token).digest();
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export class StaffSessions {
  private readonly pool: pg.Pool;
  readonly idleSeconds: number;
  readonly absoluteSeconds: number;
  readonly reauthWindowSeconds: number;
  private readonly now: () => Date;

  constructor(pool: pg.Pool, options: StaffSessionOptions = {}) {
    this.pool = pool;
    this.idleSeconds = options.idleSeconds ?? 15 * 60;
    this.absoluteSeconds = options.absoluteSeconds ?? 8 * 3600;
    this.reauthWindowSeconds = options.reauthWindowSeconds ?? 5 * 60;
    this.now = options.now ?? (() => new Date());
  }

  /** Opens a session for a gateway-verified person who is an active staff member. Anyone else gets null (and learns nothing more). */
  async open(
    identity: GatewayIdentity,
  ): Promise<{ token: string; staffId: string; maxAgeSeconds: number } | null> {
    const token = randomBytes(32).toString('base64url');
    const { rows } = await this.pool.query<{ id: string | null }>(
      'SELECT staff_open($1, $2, $3, $4, $5) AS id',
      [identity.email, identity.subject, hash(token), identity.issuedAt, this.absoluteSeconds],
    );
    const staffId = rows[0]?.id;
    return staffId ? { token, staffId, maxAgeSeconds: this.absoluteSeconds } : null;
  }

  /**
   * A request counts only with BOTH a valid session cookie and a valid gateway token for the same person. Someone who steals the cookie
   * but not the gateway login gets nothing; if the gateway token names someone else, the stolen session is ended on the spot.
   */
  async authenticate(token: string | undefined, identity: GatewayIdentity | null): Promise<Authentication> {
    if (!token || !identity || !TOKEN.test(token)) return { kind: 'none' };
    const { rows } = await this.pool.query<{
      session_id: string;
      staff_id: string;
      email: string;
      subject: string;
      reauth_at: Date;
    }>('SELECT * FROM staff_session($1, $2)', [hash(token), this.idleSeconds]);
    const r = rows[0];
    if (!r) return { kind: 'none' };
    if (r.email !== identity.email || r.subject !== identity.subject) {
      await this.pool.query('SELECT staff_end($1)', [r.session_id]);
      return { kind: 'mismatch', staffId: r.staff_id, sessionId: r.session_id };
    }
    return {
      kind: 'ok',
      session: {
        sessionId: r.session_id,
        staffId: r.staff_id,
        email: r.email,
        subject: r.subject,
        reauthAt: r.reauth_at,
      },
    };
  }

  /** Moves the proof-of-identity time forward, but only with a gateway token newer than the one on record and recent enough. */
  async reauthenticate(session: StaffSession, identity: GatewayIdentity): Promise<boolean> {
    if (identity.issuedAt <= session.reauthAt) return false;
    if (this.now().getTime() - identity.issuedAt.getTime() > this.reauthWindowSeconds * 1000) return false;
    const { rows } = await this.pool.query<{ ok: boolean }>('SELECT staff_mark_reauth($1, $2) AS ok', [
      session.sessionId,
      identity.issuedAt,
    ]);
    return rows[0]?.ok === true;
  }

  isRecentlyAuthenticated(session: StaffSession): boolean {
    return this.now().getTime() - session.reauthAt.getTime() <= this.reauthWindowSeconds * 1000;
  }

  async end(session: StaffSession): Promise<void> {
    await this.pool.query('SELECT staff_end($1)', [session.sessionId]);
  }

  async endAllFor(staffId: string): Promise<number> {
    const { rows } = await this.pool.query<{ n: number }>('SELECT staff_end_all($1) AS n', [staffId]);
    return rows[0]?.n ?? 0;
  }
}

// ---- the cookie ----------------------------------------------------------------------------------------------------------
/** __Host- makes a browser refuse the cookie unless it is Secure, Path=/ and has no Domain. It needs HTTPS, so development uses a plain name. */
export const staffCookieName = (production: boolean) => (production ? '__Host-staff' : 'staff');

export function serializeCookie(
  name: string,
  value: string,
  options: { maxAgeSeconds: number; secure: boolean },
): string {
  if (!/^[A-Za-z0-9_-]*$/.test(value)) throw new Error('cookie value must be base64url');
  return [
    `${name}=${value}`,
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    ...(options.secure ? ['Secure'] : []),
  ].join('; ');
}

export const clearedCookie = (name: string, secure: boolean) =>
  serializeCookie(name, '', { maxAgeSeconds: 0, secure });

/** Reads one cookie by exact name. A repeated name is ambiguous, so it returns nothing. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  if (!header || header.length > 4096) return undefined;
  let found: string | undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0 || part.slice(0, i).trim() !== name) continue;
    if (found !== undefined) return undefined;
    found = part.slice(i + 1).trim();
  }
  return found;
}
