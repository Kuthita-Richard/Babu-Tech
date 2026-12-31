import { cookies, headers } from 'next/headers';
import { call } from '../lib/api.ts';

const SERVICES = {
  rental: { label: 'Hire a car', about: 'Pick a car and your dates.' },
  service: { label: 'Software project', about: 'Tell us what you need built.' },
  loan: { label: 'Loan application', about: 'Apply and follow the review.' },
};
interface Item {
  id: string;
  line: keyof typeof SERVICES;
  state: string;
}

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
      <main className="wrap hero">
        <div>
          <h1>Your requests, in one place.</h1>
          <p className="lead">Hire a car or start a software project, then follow where it has got to.</p>
        </div>
        <div className="glass">
          <span className="brand">Sign in</span>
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
        </div>
      </main>
    );
  const items: Item[] = res.ok ? (await res.json()).items : [];
  const drafts = items.filter((s) => s.state === 'draft').length;
  return (
    <div className="wrap">
      <header className="bar glass">
        <span className="brand">My account</span>
        <form method="post" action="/do">
          <button name="what" value="signout">
            Sign out
          </button>
        </form>
      </header>
      <main>
        {!res.ok && <p role="alert">We cannot load your account right now. Reload in a moment.</p>}
        {q.sent && <p role="status">Request sent. Our team will review it.</p>}
        <h2>At a glance</h2>
        <div className="cards">
          <div className="glass">
            <span className="figure">{items.length - drafts}</span> sent to our team
          </div>
          <div className="glass">
            <span className="figure">{drafts}</span> not finished
          </div>
        </div>
        <h2>Start something new</h2>
        <div className="cards">
          {Object.entries(SERVICES)
            .filter(([line]) => line !== 'loan' || process.env.LOANS_LICENSED === 'true')
            .map(([line, s]) => (
              <a key={line} className="glass" href={`/new/${line}`}>
                <h3>{s.label}</h3>
                {s.about}
              </a>
            ))}
        </div>
        <h2>My requests</h2>
        {res.ok && items.length === 0 && (
          <p className="empty">Nothing yet. Choose a service to make your first request.</p>
        )}
        {items.map((s) => {
          const reached = s.state === 'draft' ? 1 : s.state === 'submitted' ? 2 : 3;
          return (
            <article key={s.id}>
              <div className="row">
                <h3>{SERVICES[s.line].label}</h3>
                {s.state === 'draft' && <a href={`/new/${s.line}?draft=${s.id}`}>Finish this request</a>}
              </div>
              <ol className="steps" aria-label="Progress">
                {['Started', 'Sent', 'With our team'].map((step, i) => (
                  <li key={step} className={i < reached ? 'done' : undefined}>
                    {i < reached ? '\u2713 ' : ''}
                    {step}
                  </li>
                ))}
              </ol>
            </article>
          );
        })}
      </main>
    </div>
  );
}
