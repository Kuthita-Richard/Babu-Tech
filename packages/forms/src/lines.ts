import type { Form } from './index.ts';

/**
 * The three business lines' forms. These are EXAMPLES from the planning documents; the real fields, options and limits are
 * [CONFIRM] with the company. Changing one is editing this table, with a new version number so old submissions still read.
 */
export const FORMS = {
  rental: {
    id: 'rental',
    version: 1,
    title: 'Car hire request',
    fields: {
      vehicleId: { kind: 'uuid', label: 'Vehicle', required: true },
      from: { kind: 'datetime', label: 'Pick-up', required: true },
      to: { kind: 'datetime', label: 'Return', required: true },
      pickup: {
        kind: 'choice',
        label: 'Pick-up point',
        options: ['kisumu_office', 'nairobi_office'],
        required: true,
      },
      driverName: { kind: 'text', label: 'Driver full name', min: 3, max: 120, required: true },
      driverLicence: {
        kind: 'text',
        label: 'Driving licence number',
        min: 4,
        max: 30,
        pattern: '^[A-Za-z0-9/-]+$',
        required: true,
      },
      notes: { kind: 'text', label: 'Notes', min: 1, max: 1000 },
    },
    rules: [{ kind: 'after', field: 'to', than: 'from' }],
  },
  loan: {
    id: 'loan',
    version: 1,
    title: 'Loan application',
    fields: {
      amount: {
        kind: 'money',
        label: 'Amount requested',
        currency: 'KES',
        min: '1000.00',
        max: '5000000.00',
        required: true,
      },
      termMonths: { kind: 'integer', label: 'Term (months)', min: 1, max: 60, required: true },
      purpose: {
        kind: 'choice',
        label: 'Purpose',
        options: ['business', 'education', 'emergency', 'other'],
        required: true,
      },
      fullName: { kind: 'text', label: 'Full name', min: 3, max: 120, required: true },
      phone: { kind: 'phone', label: 'Phone', required: true },
      consentToCheck: { kind: 'boolean', label: 'I agree to a credit check', required: true },
    },
  },
  service: {
    id: 'service',
    version: 1,
    title: 'Software project enquiry',
    fields: {
      title: { kind: 'text', label: 'Project title', min: 3, max: 120, required: true },
      description: { kind: 'text', label: 'What do you need?', min: 20, max: 4000, required: true },
      budget: {
        kind: 'choice',
        label: 'Budget range',
        options: ['under_100k', '100k_500k', '500k_2m', 'over_2m', 'not_sure'],
        required: true,
      },
      contactEmail: { kind: 'email', label: 'Contact email', required: true },
    },
  },
} as const satisfies Record<string, Form>;

export type LineId = keyof typeof FORMS;
export const isLine = (value: string): value is LineId => Object.hasOwn(FORMS, value);
