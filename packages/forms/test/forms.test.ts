import { describe as suite, expect, it } from 'vitest';
import { FORMS, describe, validate, type Form } from '../src/index.ts';

const good = {
  vehicleId: '11111111-1111-4111-8111-111111111111',
  from: '2031-01-10T09:00:00Z',
  to: '2031-01-12T09:00:00Z',
  pickup: 'kisumu_office',
  driverName: '  Ann Otieno ',
  driverLicence: 'DL-12345',
};

suite('validation', () => {
  it('accepts a good request and normalises it', () => {
    const r = validate(FORMS.rental, { ...good, notes: 'Child seat please' });
    expect(r).toMatchObject({
      ok: true,
      value: { driverName: 'Ann Otieno', from: '2031-01-10T09:00:00.000Z' },
    });
  });

  it('reports every problem at once, by field and reason, and never echoes a value', () => {
    const r = validate(FORMS.rental, {
      vehicleId: 'nope',
      from: 'tomorrow',
      pickup: 'moon',
      driverName: 'x',
      secret: 'S3CR3T',
    });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const byPath = Object.fromEntries(r.errors.map((e) => [e.path, e.code]));
    expect(byPath).toMatchObject({
      vehicleId: 'bad_format',
      from: 'bad_format',
      pickup: 'not_an_option',
      driverName: 'too_short',
      to: 'required',
      driverLicence: 'required',
      secret: 'unknown_field',
    });
    expect(JSON.stringify(r)).not.toMatch(/S3CR3T|moon|tomorrow/);
  });

  it('partial mode (drafts) allows missing fields but still checks what is there', () => {
    expect(validate(FORMS.rental, {}, { partial: true })).toEqual({ ok: true, value: {} });
    expect(validate(FORMS.rental, { pickup: 'moon' }, { partial: true })).toMatchObject({ ok: false });
    expect(validate(FORMS.rental, { nope: 1 }, { partial: true })).toMatchObject({ ok: false });
  });

  it('refuses things that are not a plain object', () => {
    for (const bad of [null, undefined, 5, 'text', [], [good]])
      expect(validate(FORMS.rental, bad)).toEqual({ ok: false, errors: [{ path: '', code: 'not_object' }] });
  });

  it('refuses __proto__ and constructor keys, even when JSON.parse makes them own properties', () => {
    const polluted = JSON.parse('{"__proto__": {"isAdmin": true}, "constructor": {"x": 1}}');
    const r = validate(FORMS.rental, polluted, { partial: true });
    expect(r.ok).toBe(false);
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
    if (!r.ok) expect(r.errors.map((e) => e.code)).toEqual(['unknown_field', 'unknown_field']);
  });

  it('rejects wrong types instead of coercing them', () => {
    const attempts: [string, unknown][] = [
      ['termMonths', '12'],
      ['termMonths', 12.5],
      ['termMonths', NaN],
      ['termMonths', Infinity],
      ['termMonths', 1e30],
      ['consentToCheck', 'true'],
      ['consentToCheck', 1],
      ['amount', 5000],
      ['fullName', 123],
      ['fullName', { a: 1 }],
      ['fullName', ['x']],
    ];
    for (const [field, value] of attempts) {
      const base = {
        amount: '5000',
        termMonths: 12,
        purpose: 'business',
        fullName: 'Ann Otieno',
        phone: '+254700000001',
        consentToCheck: true,
      };
      expect(validate(FORMS.loan, { ...base, [field]: value }).ok, `${field}=${String(value)}`).toBe(false);
    }
  });

  it('enforces bounds on numbers, money and text length', () => {
    const base = {
      amount: '5000',
      termMonths: 12,
      purpose: 'business',
      fullName: 'Ann Otieno',
      phone: '+254700000001',
      consentToCheck: true,
    };
    expect(validate(FORMS.loan, base)).toMatchObject({ ok: true, value: { amount: '5000.00' } });
    for (const over of [
      { termMonths: 0 },
      { termMonths: 61 },
      { amount: '999.99' },
      { amount: '5000000.01' },
      { amount: '-5' },
      { amount: '1e3' },
      { amount: '12.345' },
      { amount: '1,000' },
      { fullName: 'x'.repeat(121) },
    ])
      expect(validate(FORMS.loan, { ...base, ...over }).ok, JSON.stringify(over)).toBe(false);
  });

  it('checks real calendar dates and times, and orders ranges', () => {
    const f: Form = {
      id: 'd',
      version: 1,
      title: 'd',
      fields: { on: { kind: 'date', label: 'on', required: true } },
    };
    for (const ok of ['2031-02-28', '2032-02-29']) expect(validate(f, { on: ok }).ok).toBe(true);
    for (const bad of ['2031-02-29', '2031-13-01', '2031-00-10', '31-01-2031', '2031-1-1', ''])
      expect(validate(f, { on: bad }).ok, bad).toBe(false);
    expect(validate(FORMS.rental, { ...good, from: '2031-02-30T09:00:00Z' }).ok).toBe(false);
    expect(validate(FORMS.rental, { ...good, to: good.from })).toMatchObject({
      ok: false,
      errors: [{ path: 'to', code: 'bad_range' }],
    });
    expect(
      validate(FORMS.rental, { ...good, from: '2031-01-12T09:00:00Z', to: '2031-01-10T09:00:00Z' }).ok,
    ).toBe(false);
  });

  it('treats an offset time and the same instant in UTC as equal', () => {
    const r = validate(FORMS.rental, { ...good, from: '2031-01-10T12:00:00+03:00' });
    expect(r).toMatchObject({ ok: true, value: { from: '2031-01-10T09:00:00.000Z' } });
  });

  it('refuses control characters and oversized strings, and applies patterns', () => {
    expect(validate(FORMS.rental, { ...good, driverName: 'Ann\u0000Otieno' }).ok).toBe(false);
    expect(validate(FORMS.rental, { ...good, driverName: 'Ann\u202eOtieno' }).ok).toBe(true); // visible text is allowed; only control codes are not
    expect(validate(FORMS.rental, { ...good, notes: 'x'.repeat(1001) }).ok).toBe(false);
    expect(validate(FORMS.rental, { ...good, notes: 'x'.repeat(50_000) }).ok).toBe(false);
    expect(validate(FORMS.rental, { ...good, driverLicence: "DL'; DROP TABLE" }).ok).toBe(false);
  });

  it('normalises email and phone', () => {
    const s = {
      title: 'My site',
      description: 'x'.repeat(30),
      budget: 'not_sure',
      contactEmail: ' Ann@Example.COM ',
    };
    expect(validate(FORMS.service, s)).toMatchObject({
      ok: true,
      value: { contactEmail: 'ann@example.com' },
    });
    expect(validate(FORMS.service, { ...s, contactEmail: 'a@b' }).ok).toBe(false);
    const l = {
      amount: '1000',
      termMonths: 1,
      purpose: 'other',
      fullName: 'Ann Otieno',
      consentToCheck: true,
    };
    expect(validate(FORMS.loan, { ...l, phone: '+254 700-000-001' })).toMatchObject({
      ok: true,
      value: { phone: '+254700000001' },
    });
    expect(validate(FORMS.loan, { ...l, phone: '0700000001' }).ok).toBe(false);
  });

  it('treats empty strings and nulls as "not given"', () => {
    expect(validate(FORMS.rental, { ...good, notes: '' }).ok).toBe(true);
    expect(validate(FORMS.rental, { ...good, notes: null }).ok).toBe(true);
    expect(validate(FORMS.rental, { ...good, driverName: '' }).ok).toBe(false);
  });
});

suite('describing a form for a screen', () => {
  it('gives plain data with every field, its kind and limits, and no functions', () => {
    const d = describe(FORMS.loan);
    expect(d.fields.map((f) => f.name)).toEqual(Object.keys(FORMS.loan.fields));
    expect(JSON.parse(JSON.stringify(d))).toEqual(d);
    expect(d.fields.find((f) => f.name === 'purpose')).toMatchObject({
      kind: 'choice',
      options: ['business', 'education', 'emergency', 'other'],
    });
  });
  it('every form has a version and every required field is a real field', () => {
    for (const form of Object.values(FORMS) as Form[]) {
      expect(form.version).toBeGreaterThanOrEqual(1);
      for (const r of form.rules ?? [])
        expect([r.field, r.than].every((f) => Object.hasOwn(form.fields, f))).toBe(true);
    }
  });
});
