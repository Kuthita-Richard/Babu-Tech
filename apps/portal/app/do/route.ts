import { call, cookie } from '../../lib/api.ts';

const secure =
  process.env.NODE_ENV === 'production' && process.env.INSECURE_DEMO !== 'true' ? '; Secure' : '';
const keep = (name: string, value: string, age: number) =>
  `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Strict${secure}`;

export async function POST(request: Request) {
  // Only our own pages may post here.
  const origin = request.headers.get('origin');
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get('host'))
    return new Response('Forbidden', { status: 403 });
  const form = await request.formData();
  const field = (name: string) => String(form.get(name) ?? '').trim();
  const headers = new Headers();
  const go = (location: string) => {
    headers.set('location', location);
    return new Response(null, { status: 303, headers });
  };
  const send = (path: string, body?: object) => call(path, request.headers, 'POST', body);
  const what = field('what');

  if (what === 'code') {
    const res = await send('/v1/auth/code', { channel: 'email', destination: field('email') });
    if (!res.ok) return go(`/?error=${res.status}`);
    headers.append('set-cookie', keep('dest', field('email'), 600));
    return go('/');
  }
  if (what === 'verify') {
    const destination = cookie(request.headers.get('cookie'), 'dest');
    const res = await send('/v1/auth/verify', { channel: 'email', destination, code: field('code') });
    if (!res.ok) return go(`/?error=${res.status}`);
    headers.append('set-cookie', keep('session', (await res.json()).token, 86400));
    headers.append('set-cookie', keep('dest', '', 0));
    return go('/');
  }
  if (what === 'restart' || what === 'signout') {
    if (what === 'signout') await send('/v1/auth/logout');
    headers.append('set-cookie', keep(what === 'signout' ? 'session' : 'dest', '', 0));
    return go('/');
  }
  if (what !== 'request') return new Response('Not found', { status: 404 });

  const line = field('line');
  const description = await call(`/v1/forms/${encodeURIComponent(line)}`, request.headers);
  if (!description.ok) return go('/?error=400');
  const payload: Record<string, unknown> = {};
  for (const f of (await description.json()).fields as { name: string; kind: string }[]) {
    const value = field(f.name);
    if (!value) continue;
    // Times are typed as local office time (East Africa, no daylight saving).
    if (f.kind === 'datetime') payload[f.name] = new Date(`${value}+03:00`).toJSON();
    else if (f.kind === 'integer' || f.kind === 'number') payload[f.name] = Number(value);
    else if (f.kind === 'boolean') payload[f.name] = value === 'on';
    else payload[f.name] = value;
  }
  const back = `/new/${encodeURIComponent(line)}`;
  const draft = await send('/v1/submissions', { line, payload });
  if (!draft.ok) return go(`${back}?error=${draft.status}`);
  const { id } = await draft.json();
  for (const step of ['submit', 'commit']) {
    const res = await send(`/v1/submissions/${id}/${step}`);
    if (!res.ok) return go(`${back}?error=${res.status}`);
  }
  return go('/?sent=1');
}
