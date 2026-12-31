import { headers } from 'next/headers';
import { call } from '../../lib/api.ts';
import { Shell } from '../../lib/ui.tsx';

interface Car {
  id: string;
  registration: string;
  make: string;
  model: string;
  year: number;
  branchId: string;
  dailyRate: string;
  currency: string;
  status: string;
}

export default async function Cars({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  const res = await call('/v1/vehicles', await headers());
  const cars: Car[] = res.ok ? (await res.json()).items : [];
  return (
    <Shell title="Cars" at="/cars" error={error}>
      {(may) => (
        <>
          {!res.ok && <p role="alert">Cars could not be loaded. Reload the page.</p>}
          {res.ok && cars.length === 0 && <p className="empty">No cars yet.</p>}
          {cars.map((c) => (
            <article key={c.id}>
              <header>
                <span className="plate">{c.registration}</span>
                <h2>
                  {c.make} {c.model}, {c.year}
                </h2>
                <span className="state">{c.status}</span>
              </header>
              <p className="money">
                {c.currency} {c.dailyRate} a day, {c.branchId}
              </p>
              {may('car_hire.manage_fleet') && (
                <form method="post" action="/do">
                  <input type="hidden" name="id" value={c.id} />
                  <input type="hidden" name="back" value="/cars" />
                  <label>
                    Status{' '}
                    <select name="status" defaultValue={c.status}>
                      <option value="available">Available</option>
                      <option value="maintenance">In maintenance</option>
                      <option value="retired">Retired</option>
                    </select>
                  </label>
                  <label>
                    New daily rate <input name="dailyRate" inputMode="decimal" />
                  </label>
                  <button name="what" value="setcar">
                    Save car
                  </button>
                </form>
              )}
            </article>
          ))}
          {may('car_hire.manage_fleet') && (
            <article>
              <h2>Add a car</h2>
              <form method="post" action="/do">
                <input type="hidden" name="back" value="/cars" />
                <label>
                  Number plate <input name="registration" required />
                </label>
                <label>
                  Make <input name="make" required />
                </label>
                <label>
                  Model <input name="model" required />
                </label>
                <label>
                  Year <input name="year" type="number" min="1990" max="2100" required />
                </label>
                <label>
                  Branch <input name="branchId" required />
                </label>
                <label>
                  Daily rate (KES) <input name="dailyRate" inputMode="decimal" required />
                </label>
                <button className="primary" name="what" value="addcar">
                  Add car
                </button>
              </form>
            </article>
          )}
        </>
      )}
    </Shell>
  );
}
