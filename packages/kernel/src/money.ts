/**
 * Money is a whole number of the currency's smallest unit (cents, shillings) held as a bigint, so no amount is ever
 * a floating point number and no rounding happens unless a function here says so.
 */

/** Decimal places per currency. A table: supporting another currency is one row. */
export const CURRENCY_DECIMALS = {
  KES: 2,
  UGX: 0,
  TZS: 2,
  USD: 2,
  EUR: 2,
  GBP: 2,
} as const;

export type CurrencyCode = keyof typeof CURRENCY_DECIMALS;

export interface Money {
  readonly minor: bigint;
  readonly currency: CurrencyCode;
}

export class MoneyError extends Error {}

export const isCurrency = (value: string): value is CurrencyCode => Object.hasOwn(CURRENCY_DECIMALS, value);

export function money(minor: bigint | number, currency: CurrencyCode): Money {
  if (typeof minor === 'number' && !Number.isSafeInteger(minor))
    throw new MoneyError('amounts must be whole numbers of the smallest unit');
  return Object.freeze({ minor: BigInt(minor), currency });
}

function same(a: Money, b: Money): void {
  if (a.currency !== b.currency) throw new MoneyError(`cannot combine ${a.currency} and ${b.currency}`);
}

export const add = (a: Money, b: Money): Money => (same(a, b), money(a.minor + b.minor, a.currency));
export const subtract = (a: Money, b: Money): Money => (same(a, b), money(a.minor - b.minor, a.currency));
export const negate = (a: Money): Money => money(-a.minor, a.currency);
export const isZero = (a: Money): boolean => a.minor === 0n;
export const compare = (a: Money, b: Money): -1 | 0 | 1 => (
  same(a, b),
  a.minor < b.minor ? -1 : a.minor > b.minor ? 1 : 0
);

export function sum(items: readonly Money[], currency: CurrencyCode): Money {
  return items.reduce((total, item) => add(total, item), money(0n, currency));
}

export type Rounding = 'half-even' | 'half-up' | 'down' | 'up';

/** Integer division with an explicit rounding rule. Used for rates, fees and interest. */
export function divideRounded(numerator: bigint, denominator: bigint, rounding: Rounding): bigint {
  if (denominator === 0n) throw new MoneyError('division by zero');
  const negative = numerator < 0n !== denominator < 0n;
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  let q = n / d;
  const r = n % d;
  if (r !== 0n) {
    const twice = r * 2n;
    const bump =
      rounding === 'up'
        ? true
        : rounding === 'down'
          ? false
          : rounding === 'half-up'
            ? twice >= d
            : twice > d || (twice === d && q % 2n === 1n);
    if (bump) q += 1n;
  }
  return negative ? -q : q;
}

/** amount x numerator / denominator, for example a 16% rate is (16, 100). */
export function scale(a: Money, numerator: bigint, denominator: bigint, rounding: Rounding): Money {
  return money(divideRounded(a.minor * numerator, denominator, rounding), a.currency);
}

/**
 * Splits an amount in proportion to weights without losing or inventing a single unit: the parts always add back to the
 * total. Leftover units go to the largest fractional remainders, earlier entries first on ties.
 */
export function allocate(total: Money, weights: readonly bigint[]): Money[] {
  if (weights.length === 0 || weights.some((w) => w < 0n))
    throw new MoneyError('weights must be non-negative and not empty');
  const weightTotal = weights.reduce((a, b) => a + b, 0n);
  if (weightTotal === 0n) throw new MoneyError('weights must not all be zero');
  const negative = total.minor < 0n;
  const abs = negative ? -total.minor : total.minor;
  const base = weights.map((w) => (abs * w) / weightTotal);
  let left = abs - base.reduce((a, b) => a + b, 0n);
  const order = weights
    .map((w, index) => ({ index, remainder: (abs * w) % weightTotal }))
    .sort((a, b) => (a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1));
  for (const { index } of order) {
    if (left === 0n) break;
    base[index] = (base[index] as bigint) + 1n;
    left -= 1n;
  }
  return base.map((v) => money(negative ? -v : v, total.currency));
}

/** "1234.50" -> 123450 minor units. Exact: more decimals than the currency allows is an error, not a rounding. */
export function parseMoney(text: string, currency: CurrencyCode): Money {
  const decimals = CURRENCY_DECIMALS[currency];
  const match = /^(-)?(\d{1,15})(?:\.(\d+))?$/.exec(text.trim());
  if (!match) throw new MoneyError(`"${text}" is not an amount`);
  const [, sign, whole = '0', fraction = ''] = match;
  if (fraction.length > decimals) throw new MoneyError(`${currency} has ${decimals} decimal places`);
  const minor = BigInt(whole + fraction.padEnd(decimals, '0'));
  return money(sign ? -minor : minor, currency);
}

export function formatMoney(a: Money, options: { code?: boolean } = {}): string {
  const decimals = CURRENCY_DECIMALS[a.currency];
  const abs = a.minor < 0n ? -a.minor : a.minor;
  const scaleBy = 10n ** BigInt(decimals);
  const whole = (abs / scaleBy).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const fraction = decimals > 0 ? `.${(abs % scaleBy).toString().padStart(decimals, '0')}` : '';
  return `${a.minor < 0n ? '-' : ''}${options.code === false ? '' : `${a.currency} `}${whole}${fraction}`;
}
