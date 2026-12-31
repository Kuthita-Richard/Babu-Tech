import { cookies, headers } from 'next/headers';
import { call } from '../lib/api.ts';

const SERVICES = { rental: 'Hire a car', loan: 'Apply for a loan', service: 'Software services' };

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; sent?: string }>;
}) {
  const q = await searchParams;
  const res = await call('/v1/submissions', await headers());
  const waiting = (await cookies()).get('dest')?.value;
  if (res.status === 401)
    return (
      <main className="gate glass">
        <h1>My account</h1>
        {q.error && (
          <p role="alert">
            {q.error === '429'
              ? 'Too many tries. Wait a few minutes.'
              : 'That did not work. Check it and try again.'}
          </p>
        )}
        {waiting && process.env.INSECURE_DEMO === 'true' && (
          <p role="status">Demo: no email is sent. Your code is in the PowerShell or terminal window.</p>
        )}
        <form method="post" action="/do" className="stack">
          {waiting ? (
            <label>
              Code sent to {waiting}{' '}
              <input
                name="code"
                inputMode="numeric"
                pattern="[0-9]{6}"
                autoComplete="one-time-code"
                required
              />
            </label>
          ) : (
            <label>
              Email <input name="email" type="email" autoComplete="email" required />
            </label>
          )}
          <button className="primary" name="what" value={waiting ? 'verify' : 'code'}>
            {waiting ? 'Sign in' : 'Send me a code'}
          </button>
        </form>
        {waiting && (
          <form method="post" action="/do" className="stack">
            <button name="what" value="restart">
              Use another email
            </button>
          </form>
        )}
      </main>
    );
  const items: { id: string; line: keyof typeof SERVICES; state: string }[] = res.ok
    ? (await res.json()).items
    : [];
  return (
    <div className="page">
      <nav className="glass">
        <strong>My account</strong>
        <form method="post" action="/do">
          <button name="what" value="signout">
            Sign out
          </button>
        </form>
      </nav>
      <main>
        {!res.ok && <p role="alert">We cannot load your account right now.</p>}
        {q.sent && (
          <p className="empty" role="status">
            Request sent. Our team will review it.
          </p>
        )}
        <h1>Start a request</h1>
        <p className="tabs">
          {Object.entries(SERVICES).map(([line, label]) => (
            <a key={line} href={`/new/${line}`}>
              {label}
            </a>
          ))}
        </p>
        <h2>My requests</h2>
        {items.length === 0 && <p className="empty">Nothing yet.</p>}
        {items.map((s) => (
          <article key={s.id}>
            <header>
              <h2>{SERVICES[s.line]}</h2>
              <span className="state">{s.state}</span>
            </header>
          </article>
        ))}
      </main>
    </div>
  );
}
