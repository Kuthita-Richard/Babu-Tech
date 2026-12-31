import { cookies, headers } from 'next/headers';
import { call } from './api.ts';

const PROBLEMS: Record<string, string> = {
  '400': 'Check what you typed, then try again.',
  '401': 'You are signed out. Sign in again.',
  '403': 'Your role does not allow that.',
  '409': 'That no longer fits: the car or booking has changed, or the plate already exists.',
};

export const when = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Nairobi',
  }).format(new Date(iso));

/** The frame every screen shares: sign-in state, navigation, and the reason when something was refused. */
export async function Shell({
  title,
  at,
  error,
  children,
}: {
  title: string;
  at: '/' | '/cars';
  error?: string;
  children: (may: (action: string) => boolean) => React.ReactNode;
}) {
  const me = await call('/v1/me', await headers());
  const body = me.ok ? await me.json() : null;
  const may = (action: string) => !!body?.actions.some((a: { action: string }) => a.action === action);
  const solid = (await cookies()).get('solid')?.value === '1';
  const problem = error && (PROBLEMS[error] ?? 'Something went wrong. Try again.');
  if (!body)
    return (
      <main className="gate glass" data-solid={solid}>
        <h1>Back office</h1>
        {problem && <p role="alert">{problem}</p>}
        {me.status === 401 ? (
          <form method="post" action="/do">
            <p>Staff only. Your sign-in is checked before anything opens.</p>
            <button className="primary" name="what" value="signin">
              Sign in
            </button>
          </form>
        ) : (
          <p role="alert">The service is unavailable. Try again shortly.</p>
        )}
      </main>
    );
  return (
    <div className="frame" data-solid={solid}>
      <nav className="glass" aria-label="Main">
        <strong>Back office</strong>
        <a href="/" aria-current={at === '/' ? 'page' : undefined}>
          Bookings
        </a>
        <a href="/cars" aria-current={at === '/cars' ? 'page' : undefined}>
          Cars
        </a>
        <form method="post" action="/do">
          <input type="hidden" name="back" value={at} />
          <small>{body.email}</small>
          <button name="what" value="glass">
            {solid ? 'Use glass' : 'Reduce transparency'}
          </button>
          <button name="what" value="signout">
            Sign out
          </button>
        </form>
      </nav>
      <main>
        <h1>{title}</h1>
        {problem && <p role="alert">{problem}</p>}
        {may('car_hire.view') ? children(may) : <p className="empty">Your role does not include car hire.</p>}
      </main>
    </div>
  );
}
