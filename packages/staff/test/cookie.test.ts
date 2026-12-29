import { describe, expect, it } from 'vitest';
import { clearedCookie, readCookie, serializeCookie, staffCookieName } from '../src/index.ts';

describe('the staff cookie', () => {
  it('is HttpOnly, SameSite=Strict, Path=/, and Secure with the __Host- name in production', () => {
    const prod = serializeCookie(staffCookieName(true), 'abc_DEF-123', {
      maxAgeSeconds: 28800,
      secure: true,
    });
    expect(prod).toBe('__Host-staff=abc_DEF-123; Max-Age=28800; Path=/; HttpOnly; SameSite=Strict; Secure');
    expect(prod).not.toMatch(/Domain/i);
    const dev = serializeCookie(staffCookieName(false), 'abc', { maxAgeSeconds: 60, secure: false });
    expect(dev).toBe('staff=abc; Max-Age=60; Path=/; HttpOnly; SameSite=Strict');
  });
  it('refuses a value that is not base64url (no header injection), and clears with Max-Age=0', () => {
    for (const bad of ['a b', 'a;b', 'a\r\nSet-Cookie: x=y', 'é', 'a=b', '"q"'])
      expect(() => serializeCookie('staff', bad, { maxAgeSeconds: 1, secure: true }), bad).toThrow();
    expect(clearedCookie('__Host-staff', true)).toContain('Max-Age=0');
    expect(clearedCookie('__Host-staff', true).startsWith('__Host-staff=;')).toBe(true);
    expect(serializeCookie('s', 'x', { maxAgeSeconds: -50, secure: true })).toContain('Max-Age=0');
  });
  it('reads exactly the named cookie, and nothing when it is repeated, prefixed, or the header is oversize', () => {
    expect(readCookie('a=1; staff=VALUE; b=2', 'staff')).toBe('VALUE');
    expect(readCookie('staff=VALUE', 'staff')).toBe('VALUE');
    expect(readCookie('xstaff=BAD; staffy=BAD', 'staff')).toBeUndefined();
    expect(readCookie('staff=A; staff=B', 'staff')).toBeUndefined();
    expect(readCookie(`staff=${'x'.repeat(5000)}`, 'staff')).toBeUndefined();
    expect(readCookie(undefined, 'staff')).toBeUndefined();
    expect(readCookie('', 'staff')).toBeUndefined();
    expect(readCookie('novalue; staff', 'staff')).toBeUndefined();
    expect(readCookie('__Host-staff=P; staff=D', '__Host-staff')).toBe('P');
  });
});
