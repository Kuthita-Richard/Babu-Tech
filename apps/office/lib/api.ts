/** The office pages talk to the office API only from the server. The browser's own facts are passed on, never invented. */
const API = process.env.OFFICE_API_URL ?? 'http://127.0.0.1:4002';
const PASS = ['cookie', 'cf-access-jwt-assertion', 'origin', 'sec-fetch-site'];

export const call = (path: string, from: Headers, method = 'GET', body?: object) => {
  const headers = new Headers();
  for (const name of PASS) {
    const value = from.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (body) headers.set('content-type', 'application/json');
  return fetch(API + path, {
    method,
    headers,
    cache: 'no-store',
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
};

/** Which buttons a rental in each state gets. The API still decides whether the move is allowed. */
export const MOVES: Record<string, string[]> = {
  requested: ['confirm', 'reject', 'cancel'],
  confirmed: ['start', 'cancel'],
  active: ['return'],
};

type Step = { method: string; path: string; body?: object };
const UUID = /^[0-9a-f-]{36}$/;

/** A form may only ask for what is listed here, so it cannot steer the server anywhere else. The API checks every value. */
export function plan(what: string, field: (name: string) => string): Step | null {
  const id = field('id');
  if (what === 'signin') return { method: 'POST', path: '/v1/session' };
  if (what === 'signout') return { method: 'DELETE', path: '/v1/session' };
  if (what === 'addcar')
    return {
      method: 'POST',
      path: '/v1/vehicles',
      body: {
        registration: field('registration'),
        make: field('make'),
        model: field('model'),
        year: Number(field('year')),
        branchId: field('branchId'),
        dailyRate: field('dailyRate'),
      },
    };
  if (!UUID.test(id)) return null;
  if (what === 'setcar') {
    const rate = field('dailyRate');
    return {
      method: 'PATCH',
      path: `/v1/vehicles/${id}`,
      body: { status: field('status'), ...(rate && { dailyRate: rate }) },
    };
  }
  if (!Object.values(MOVES).flat().includes(what)) return null;
  const deposit = what === 'confirm' ? field('deposit') : '';
  return { method: 'POST', path: `/v1/rentals/${id}/${what}`, body: deposit ? { deposit } : {} };
}
