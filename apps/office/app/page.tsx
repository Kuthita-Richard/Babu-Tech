import { headers } from 'next/headers';
import { MOVES, call } from '../lib/api.ts';
import { Shell, when } from '../lib/ui.tsx';

interface Rental {
  id: string;
  status: string;
  from: string;
  to: string;
  dailyRate: string;
  currency: string;
  deposit: string | null;
  pickup: string;
  driverName: string;
  vehicle: { registration: string; make: string; model: string };
  customer: { name: string; phone: string | null; email: string | null };
}
const STATES = ['requested', 'confirmed', 'active', 'returned', 'cancelled', 'rejected'];
const MARK: Record<string, string> = {
  requested: '?',
  confirmed: '✓',
  active: '▶',
  returned: '↩',
  cancelled: '✕',
  rejected: '✕',
};
const LABEL: Record<string, string> = {
  confirm: 'Confirm booking',
  reject: 'Reject',
  cancel: 'Cancel booking',
  start: 'Hand over car',
  return: 'Take car back',
};

export default async function Bookings({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; status?: string }>;
}) {
  const q = await searchParams;
  const status = STATES.includes(q.status ?? '') ? q.status : undefined;
  const res = await call(`/v1/rentals${status ? `?status=${status}` : ''}`, await headers());
  const items: Rental[] = res.ok ? (await res.json()).items : [];
  return (
    <Shell title="Bookings" at="/" error={q.error}>
      {(may) => (
        <>
          <p className="tabs">
            {[undefined, ...STATES].map((s) => (
              <a
                key={s ?? 'all'}
                href={s ? `/?status=${s}` : '/'}
                aria-current={s === status ? 'page' : undefined}
              >
                {s ?? 'all'}
              </a>
            ))}
          </p>
          {!res.ok && <p role="alert">Bookings could not be loaded. Reload the page.</p>}
          {res.ok && items.length === 0 && <p className="empty">No bookings here yet.</p>}
          {items.map((r) => (
            <article key={r.id}>
              <header>
                <span className="plate">{r.vehicle.registration}</span>
                <h2>{r.customer.name}</h2>
                <span className={`state ${r.status}`}>
                  <span aria-hidden="true">{MARK[r.status]}</span> {r.status}
                </span>
              </header>
              <dl>
                <dt>Car</dt>
                <dd>
                  {r.vehicle.make} {r.vehicle.model}
                </dd>
                <dt>Out</dt>
                <dd>
                  {when(r.from)}, {r.pickup.replaceAll('_', ' ')}
                </dd>
                <dt>Back</dt>
                <dd>{when(r.to)}</dd>
                <dt>Driver</dt>
                <dd>{r.driverName}</dd>
                <dt>Contact</dt>
                <dd>{r.customer.phone ?? r.customer.email ?? 'None given'}</dd>
                <dt>Daily rate</dt>
                <dd className="money">
                  {r.currency} {r.dailyRate}
                </dd>
                {r.deposit !== null && (
                  <>
                    <dt>Deposit</dt>
                    <dd className="money">
                      {r.currency} {r.deposit}
                    </dd>
                  </>
                )}
              </dl>
              {may('car_hire.update_team') && MOVES[r.status] && (
                <form method="post" action="/do">
                  <input type="hidden" name="id" value={r.id} />
                  {r.status === 'requested' && (
                    <label>
                      Deposit ({r.currency}) <input name="deposit" inputMode="decimal" />
                    </label>
                  )}
                  {MOVES[r.status]!.map((move, i) => (
                    <button key={move} name="what" value={move} className={i === 0 ? 'primary' : undefined}>
                      {LABEL[move]}
                    </button>
                  ))}
                </form>
              )}
            </article>
          ))}
        </>
      )}
    </Shell>
  );
}
