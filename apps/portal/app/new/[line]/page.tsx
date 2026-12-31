import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { call } from '../../../lib/api.ts';

interface Field {
  name: string;
  kind: string;
  label: string;
  required?: boolean;
  options?: string[];
}
interface Car {
  id: string;
  make: string;
  model: string;
  year: number;
  dailyRateMinor: string;
  currency: string;
}
const price = (minor: string) => `${minor.slice(0, -2).replace(/\B(?=(\d{3})+$)/g, ',')}.${minor.slice(-2)}`;

/** The form is whatever the API says it is, so changing a field needs no change here. */
export default async function NewRequest({
  params,
  searchParams,
}: {
  params: Promise<{ line: string }>;
  searchParams: Promise<{ error?: string; fields?: string; draft?: string }>;
}) {
  const [{ line }, { error, fields = '', draft = '' }, from] = await Promise.all([
    params,
    searchParams,
    headers(),
  ]);
  if (line === 'loan' && process.env.LOANS_LICENSED !== 'true') notFound();
  const me = await call('/v1/me', from);
  if (me.status === 401) redirect('/');
  const res = await call(`/v1/forms/${encodeURIComponent(line)}`, from);
  if (!res.ok) notFound();
  const form: { title: string; fields: Field[] } = await res.json();
  const cars: Car[] = form.fields.some((f) => f.name === 'vehicleId')
    ? (await (await call('/v1/cars', from)).json()).items
    : [];

  const id = /^[0-9a-f-]{36}$/.test(draft) ? draft : '';
  const saved = id ? await call(`/v1/submissions/${id}`, from) : null;
  const typed: Record<string, unknown> = saved?.ok ? (await saved.json()).payload : {};
  const wrong = form.fields.filter((f) => fields.split(',').includes(f.name)).map((f) => f.label);
  /** Stored times are UTC; the input wants office time (East Africa, UTC+3). */
  const shown = (f: Field) => {
    const v = typed[f.name];
    if (v === undefined) return '';
    return f.kind === 'datetime'
      ? new Date(Date.parse(String(v)) + 3 * 3_600_000).toISOString().slice(0, 16)
      : String(v);
  };

  const input = (f: Field) => {
    const shared = { name: f.name, required: f.required, defaultValue: shown(f) };
    if (f.name === 'vehicleId')
      return (
        <select {...shared}>
          <option value="">Choose a car</option>
          {cars.map((c) => (
            <option key={c.id} value={c.id}>
              {c.make} {c.model} {c.year}, {c.currency} {price(c.dailyRateMinor)} a day
            </option>
          ))}
        </select>
      );
    if (f.options)
      return (
        <select {...shared}>
          <option value="">Choose one</option>
          {f.options.map((o) => (
            <option key={o} value={o}>
              {o.replaceAll('_', ' ')}
            </option>
          ))}
        </select>
      );
    if (f.kind === 'boolean')
      return <input name={f.name} type="checkbox" defaultChecked={typed[f.name] === true} />;
    if (f.name === 'notes' || f.name === 'description') return <textarea {...shared} rows={4} />;
    return (
      <input
        {...shared}
        type={f.kind === 'datetime' ? 'datetime-local' : f.kind === 'date' ? 'date' : 'text'}
        inputMode={f.kind === 'money' ? 'decimal' : undefined}
      />
    );
  };

  return (
    <main className="wrap narrow">
      <a href="/">Back to my account</a>
      <h1>{form.title}</h1>
      {error && (
        <p role="alert">
          {error === 'taken'
            ? 'That car is already taken for those dates. Choose other dates or another car.'
            : wrong.length
              ? `Check: ${wrong.join(', ')}.`
              : 'We could not send that. Try again.'}
        </p>
      )}
      <article>
        <form method="post" action="/do" className="stack">
          <input type="hidden" name="line" value={line} />
          {saved?.ok && <input type="hidden" name="draft" value={id} />}
          {form.fields.map((f) => (
            <label key={f.name}>
              {f.label}
              {f.required ? '' : ' (optional)'}
              {input(f)}
            </label>
          ))}
          <button className="primary" name="what" value="request">
            Send request
          </button>
        </form>
      </article>
    </main>
  );
}
