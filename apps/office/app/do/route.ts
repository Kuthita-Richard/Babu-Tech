import { call, target } from '../../lib/api.ts';

export async function POST(request: Request) {
  const form = await request.formData();
  const what = String(form.get('what') ?? '');
  const path = target(what, String(form.get('id') ?? ''));
  if (!path) return new Response('Not found', { status: 404 });
  const deposit = String(form.get('deposit') ?? '');
  const res = await call(
    path,
    request.headers,
    'POST',
    what === 'signin' ? undefined : what === 'confirm' && deposit ? { deposit } : {},
  );
  // A relative address, so the host a request claims to be for never decides where the browser goes.
  const headers = new Headers({ location: res.ok ? '/' : `/?error=${res.status}` });
  for (const cookie of res.headers.getSetCookie()) headers.append('set-cookie', cookie);
  return new Response(null, { status: 303, headers });
}
