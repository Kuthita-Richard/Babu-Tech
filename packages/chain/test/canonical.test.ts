import { describe, expect, it } from 'vitest';
import { CanonicalError, canonical } from '../src/index.ts';

describe('canonical form', () => {
  it('ignores key order and spacing in the input', () => {
    expect(canonical({ b: 1, a: { d: 2, c: [3, { z: 1, y: 2 }] } })).toBe(
      canonical({ a: { c: [3, { y: 2, z: 1 }], d: 2 }, b: 1 }),
    );
    expect(canonical({ a: 1 })).toBe('{"a":1}');
  });

  it('keeps different values different, including across types', () => {
    const forms = [
      5,
      '5',
      5n,
      true,
      'true',
      null,
      'null',
      [5],
      { a: 5 },
      [],
      {},
      '',
      0,
      false,
      new Date(5),
      new Uint8Array([5]),
    ];
    const out = forms.map((f) => canonical(f));
    expect(new Set(out).size).toBe(forms.length);
  });

  it('distinguishes bigint from number from string, and array order matters', () => {
    expect(canonical(10n)).not.toBe(canonical(10));
    expect(canonical([1, 2])).not.toBe(canonical([2, 1]));
    expect(canonical({ a: 1, b: 2 })).not.toBe(canonical({ a: 2, b: 1 }));
  });

  it('refuses a plain object that imitates a type tag', () => {
    expect(() => canonical({ $: 'bigint', v: '5' })).toThrow(CanonicalError);
    expect(() => canonical({ nested: { $: 'date', v: '2020-01-01T00:00:00.000Z' } })).toThrow(CanonicalError);
  });

  it('refuses values with no single meaning', () => {
    const cyc: Record<string, unknown> = {};
    cyc.self = cyc;
    for (const bad of [
      undefined,
      NaN,
      Infinity,
      -Infinity,
      cyc,
      () => 1,
      Symbol('x'),
      new Map(),
      new Set(),
      new (class A {})(),
      { a: undefined },
      new Date('nope'),
    ])
      expect(() => canonical(bad), String(bad)).toThrow(CanonicalError);
  });

  it('allows the same object twice (not a cycle) and treats -0 as 0', () => {
    const shared = { x: 1 };
    expect(canonical([shared, shared])).toBe('[{"x":1},{"x":1}]');
    expect(canonical(-0)).toBe(canonical(0));
  });

  it('handles awkward text exactly', () => {
    expect(canonical('a"b\\c\n\u2028é😀')).toBe(JSON.stringify('a"b\\c\n\u2028é😀'));
    expect(canonical({ é: 1, e: 2 })).toBe('{"e":2,"é":1}');
  });

  it('accepts null-prototype objects', () => {
    const o = Object.create(null) as Record<string, number>;
    o.a = 1;
    expect(canonical(o)).toBe('{"a":1}');
  });
});
