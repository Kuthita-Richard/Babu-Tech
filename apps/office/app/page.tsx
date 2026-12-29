import { headers } from 'next/headers';
import { MOVES, call } from '../lib/api.ts';

interface Rental {
  id: string;
  status: string;
  [key: string]: unknown;
}
const PROBLEMS: Record<string, string> = {
  '400': 'Check what you typed.',
  '401': 'You could not be signed in.',
  '403': 'You are not allowed to do that.',
  '409': 'That is no longer possible. The car or the booking has changed.',
};

export default async function Page({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const res = await call('/v1/rentals', await headers());
  const items: Rental[] = res.ok ? (await res.json()).items : [];
  return (
    <main>
      <h1>Car hire</h1>
      {error && <p role="alert">{PROBLEMS[error] ?? 'Something went wrong. Try again.'}</p>}
      {res.status === 401 && (
        <form method="post" action="/do">
          <button name="what" value="signin">
            Sign in
          </button>
        </form>
      )}
      {res.status === 403 && <p>Your role does not include car hire.</p>}
      {res.status >= 500 && <p>The service is unavailable. Try again shortly.</p>}
      {res.ok && items.length === 0 && <p>No rentals yet.</p>}
      {items.map((r) => (
        <article key={r.id}>
          <h2>{r.status}</h2>
          <dl>
            {Object.entries(r)
              .filter(([k, v]) => !['id', 'status'].includes(k) && v !== null && typeof v !== 'object')
              .map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{String(v)}</dd>
                </div>
              ))}
          </dl>
          <form method="post" action="/do">
            <input type="hidden" name="id" value={r.id} />
            {r.status === 'requested' && (
              <input name="deposit" inputMode="decimal" placeholder="Deposit (KES)" />
            )}
            {(MOVES[r.status] ?? []).map((move) => (
              <button key={move} name="what" value={move}>
                {move}
              </button>
            ))}
          </form>
        </article>
      ))}
    </main>
  );
}
