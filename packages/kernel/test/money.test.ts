import { describe, expect, it } from 'vitest';
import {
  add,
  allocate,
  compare,
  divideRounded,
  formatMoney,
  money,
  MoneyError,
  parseMoney,
  scale,
  subtract,
  sum,
} from '../src/index.ts';

const kes = (n: bigint | number) => money(n, 'KES');

describe('money basics', () => {
  it('adds, subtracts and compares in whole minor units', () => {
    expect(add(kes(150), kes(275)).minor).toBe(425n);
    expect(subtract(kes(100), kes(250)).minor).toBe(-150n);
    expect(compare(kes(1), kes(2))).toBe(-1);
    expect(sum([kes(1), kes(2), kes(3)], 'KES').minor).toBe(6n);
    expect(sum([], 'USD')).toEqual({ minor: 0n, currency: 'USD' });
  });

  it('refuses to mix currencies and fractional or unsafe numbers', () => {
    expect(() => add(kes(1), money(1, 'USD'))).toThrow(MoneyError);
    expect(() => compare(kes(1), money(1, 'USD'))).toThrow(MoneyError);
    expect(() => money(1.5, 'KES')).toThrow(MoneyError);
    expect(() => money(Number.MAX_SAFE_INTEGER + 1, 'KES')).toThrow(MoneyError);
    expect(() => money(NaN, 'KES')).toThrow(MoneyError);
  });

  it('is frozen, so an amount cannot be edited after it is made', () => {
    const a = kes(5);
    expect(() => {
      (a as { minor: bigint }).minor = 9n;
    }).toThrow();
  });

  it('handles amounts far beyond floating point precision', () => {
    const big = money(123456789012345678901234567890n, 'KES');
    expect(add(big, kes(1)).minor).toBe(123456789012345678901234567891n);
  });
});

describe('parsing and formatting', () => {
  it('parses exactly and refuses extra precision instead of rounding it away', () => {
    expect(parseMoney('1234.50', 'KES').minor).toBe(123450n);
    expect(parseMoney('7', 'KES').minor).toBe(700n);
    expect(parseMoney('0.5', 'KES').minor).toBe(50n);
    expect(parseMoney('-3.05', 'USD').minor).toBe(-305n);
    expect(parseMoney('1500', 'UGX').minor).toBe(1500n);
    for (const bad of ['1.234', '', 'abc', '1,000', '1e3', '--1', '.5', '1.', '1 000', '0x10'])
      expect(() => parseMoney(bad, 'KES'), bad).toThrow(MoneyError);
    expect(() => parseMoney('1.5', 'UGX')).toThrow(MoneyError);
  });

  it('formats with grouping, sign and currency decimals', () => {
    expect(formatMoney(kes(123456789))).toBe('KES 1,234,567.89');
    expect(formatMoney(kes(-5))).toBe('-KES 0.05');
    expect(formatMoney(money(1500000n, 'UGX'))).toBe('UGX 1,500,000');
    expect(formatMoney(kes(100), { code: false })).toBe('1.00');
  });

  it('round-trips parse and format for many values', () => {
    for (let i = 0; i < 500; i++) {
      const minor = BigInt(Math.floor(Math.random() * 1e12)) - 500000000000n;
      const m = kes(minor);
      expect(parseMoney(formatMoney(m, { code: false }).replace(/,/g, ''), 'KES')).toEqual(m);
    }
  });
});

describe('rounding', () => {
  it.each([
    [5n, 2n, 'half-even', 2n],
    [7n, 2n, 'half-even', 4n],
    [5n, 2n, 'half-up', 3n],
    [-5n, 2n, 'half-up', -3n],
    [5n, 2n, 'down', 2n],
    [5n, 2n, 'up', 3n],
    [-5n, 2n, 'down', -2n],
    [10n, 5n, 'up', 2n],
    [1n, 3n, 'half-even', 0n],
    [2n, 3n, 'half-even', 1n],
    [5n, -2n, 'half-even', -2n],
  ] as const)('%s / %s %s = %s', (n, d, mode, expected) => {
    expect(divideRounded(n, d, mode)).toBe(expected);
  });

  it('refuses division by zero and scales by a rate', () => {
    expect(() => divideRounded(1n, 0n, 'down')).toThrow(MoneyError);
    expect(scale(kes(100000), 16n, 100n, 'half-even').minor).toBe(16000n);
    expect(scale(kes(1), 1n, 3n, 'up').minor).toBe(1n);
  });
});

describe('allocation never loses or invents a unit', () => {
  it('splits evenly and gives leftovers to the largest remainders', () => {
    expect(allocate(kes(100), [1n, 1n, 1n]).map((m) => m.minor)).toEqual([34n, 33n, 33n]);
    expect(allocate(kes(5), [3n, 7n]).map((m) => m.minor)).toEqual([2n, 3n]);
    expect(allocate(kes(-100), [1n, 1n, 1n]).map((m) => m.minor)).toEqual([-34n, -33n, -33n]);
    expect(allocate(kes(0), [1n, 2n]).map((m) => m.minor)).toEqual([0n, 0n]);
  });

  it('always adds back to the total (randomised)', () => {
    for (let i = 0; i < 2000; i++) {
      const total = BigInt(Math.floor(Math.random() * 2e9) - 1e9);
      const weights = Array.from({ length: 1 + Math.floor(Math.random() * 9) }, () =>
        BigInt(Math.floor(Math.random() * 50)),
      );
      if (weights.every((w) => w === 0n)) continue;
      const parts = allocate(kes(total), weights);
      expect(sum(parts, 'KES').minor).toBe(total);
      parts.forEach((p, idx) => {
        if (weights[idx] === 0n) expect(p.minor).toBe(0n); // zero weight gets nothing
      });
    }
  });

  it('refuses nonsense weights', () => {
    expect(() => allocate(kes(1), [])).toThrow(MoneyError);
    expect(() => allocate(kes(1), [0n, 0n])).toThrow(MoneyError);
    expect(() => allocate(kes(1), [1n, -1n])).toThrow(MoneyError);
  });
});
