/** Server only. The session token lives in an HttpOnly cookie, so no script in the browser can read it. */
const API = process.env.CUSTOMER_API_URL ?? 'http://127.0.0.1:4001';

export function cookie(header: string | null, name: string): string {
  const found = header?.split('; ').find((c) => c.startsWith(`${name}=`));
  return found ? decodeURIComponent(found.slice(name.length + 1)) : '';
}

export function call(path: string, from: Headers, method = 'GET', body?: object) {
  const headers = new Headers();
  const token = cookie(from.get('cookie'), 'session');
  if (token) headers.set('authorization', `Bearer ${token}`);
  // Without this the API would count every customer as one address and rate-limit them together.
  const via = from.get('x-forwarded-for');
  if (via) headers.set('x-forwarded-for', via);
  if (body) headers.set('content-type', 'application/json');
  return fetch(API + path, {
    method,
    headers,
    cache: 'no-store',
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
