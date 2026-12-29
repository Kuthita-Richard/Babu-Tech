import { createHash, randomBytes, randomInt } from 'node:crypto';
import type pg from 'pg';
import { keyedHash } from '@co/chain';
import { normalizeEmail, normalizePhone } from '@co/forms';
import { accountForSession, endSession, issueCode, signIn } from '@co/front';

export type Channel = 'sms' | 'email';

export interface Notifier {
  send(message: { channel: Channel; destination: string; body: string }): Promise<void>;
}

/** Development only: prints the message. The server refuses to use it in production. */
export class ConsoleNotifier implements Notifier {
  async send(message: { channel: Channel; destination: string; body: string }): Promise<void> {
    process.stdout.write(`[dev notifier] ${message.channel} to ${message.destination}: ${message.body}\n`);
  }
}

export class InvalidDestination extends Error {}

export interface AuthOptions {
  pepper: Buffer;
  sessionSeconds: number;
  idleSeconds: number;
  now?: () => Date;
}

const hex = (h: string) => Buffer.from(h, 'hex');
const sha256 = (text: string) => createHash('sha256').update(text).digest();

export class AuthService {
  private readonly pool: pg.Pool;
  private readonly notifier: Notifier;
  private readonly options: AuthOptions;

  constructor(pool: pg.Pool, notifier: Notifier, options: AuthOptions) {
    if (options.pepper.length < 32) throw new Error('the pepper must be at least 32 bytes');
    this.pool = pool;
    this.notifier = notifier;
    this.options = options;
  }

  private normalize(channel: Channel, raw: string): string | null {
    return channel === 'email' ? normalizeEmail(raw) : normalizePhone(raw);
  }

  /**
   * Sends a code when allowed. Whether a code was sent, held back by the cooldown or hour cap, or the destination is new or
   * known is never visible to the caller. Only a destination that is not shaped like an email or phone number is reported.
   */
  async requestCode(channel: Channel, destination: string): Promise<void> {
    const normalized = this.normalize(channel, destination);
    if (!normalized) throw new InvalidDestination();
    const code = randomInt(0, 1_000_000).toString().padStart(6, '0');
    const stored = await issueCode(this.pool, {
      targetHash: hex(keyedHash(this.options.pepper, 'otp-target', normalized)),
      codeHash: hex(keyedHash(this.options.pepper, 'otp-code', normalized, code)),
      purpose: 'signin',
    });
    if (!stored) return;
    try {
      await this.notifier.send({
        channel,
        destination: normalized,
        body: `Your sign-in code is ${code}. It works for 10 minutes. Do not share it.`,
      });
    } catch {
      // A provider outage must not change the response or leak anything. The code simply expires.
    }
  }

  /** A session token on success; null for every failure, whatever the reason. */
  async verifyCode(
    channel: Channel,
    destination: string,
    code: string,
    userAgent?: string,
  ): Promise<{ token: string; expiresAt: Date } | null> {
    const normalized = this.normalize(channel, destination);
    if (!normalized || !/^[0-9]{6}$/.test(code)) return null;
    const token = randomBytes(32).toString('base64url');
    const accountId = await signIn(this.pool, {
      targetHash: hex(keyedHash(this.options.pepper, 'otp-target', normalized)),
      codeHash: hex(keyedHash(this.options.pepper, 'otp-code', normalized, code)),
      ...(channel === 'email' ? { email: normalized } : { phone: normalized }),
      tokenHash: sha256(token),
      userAgentHash: userAgent
        ? hex(keyedHash(this.options.pepper, 'user-agent', userAgent.slice(0, 512)))
        : null,
      sessionSeconds: this.options.sessionSeconds,
    });
    if (!accountId) return null;
    const now = (this.options.now ?? (() => new Date()))();
    return { token, expiresAt: new Date(now.getTime() + this.options.sessionSeconds * 1000) };
  }

  authenticate(token: string): Promise<string | null> {
    return accountForSession(this.pool, sha256(token), this.options.idleSeconds);
  }

  logout(token: string): Promise<void> {
    return endSession(this.pool, sha256(token));
  }
}
