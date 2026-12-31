import { call, plan } from '../../lib/api.ts';

export async function POST(request: Request) {
  const form = await request.formData();
  const field = (name: string) => String(form.get(name) ?? '').trim();
  const what = field('what');
  const back = field('back') === '/cars' ? '/cars' : '/';
  const headers = new Headers({ location: back });
  if (what === 'glass') {
    // A display preference only. It holds nothing about the person.
    const solid = /(^|; )solid=1/.test(request.headers.get('cookie') ?? '');
    headers.append('set-cookie', `solid=${solid ? 0 : 1}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly`);
    return new Response(null, { status: 303, headers });
  }
  const step = plan(what, field);
  if (!step) return new Response('Not found', { status: 404 });
  const res = await call(step.path, request.headers, step.method, step.body);
  // A relative address, so the host a request claims to be for never decides where the browser goes.
  if (!res.ok) headers.set('location', `${back}?error=${res.status}`);
  for (const cookie of res.headers.getSetCookie()) headers.append('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
}
