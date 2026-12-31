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

export { MOVES, plan } from './plan.ts';
