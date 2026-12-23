// Varun & Shreya wedding planner: sends a message to every phone that turned notifications on.
// Supabase > Edge Functions > Deploy a new function > Via Editor. Name it exactly: notify
// Replace the sample code with all of this, deploy, then turn OFF "Verify JWT" in the function's settings.
// It checks the family password itself. There are no secrets in this file: it makes its own keys and keeps them in your database.

const URL_ = Deno.env.get('SUPABASE_URL')!;
const KEY = (() => { try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default } catch { return '' } })() || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const SITE = 'https://shreyakarnik.github.io/shreya-varun-planner/';
const HOSTS = [/^fcm\.googleapis\.com$/, /\.push\.apple\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-planner-code', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const say = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

async function rest(path: string, o: any = {}): Promise<any> {
  const r = await fetch(`${URL_}/rest/v1/${path}`, { ...o, headers: { apikey: KEY, ...(KEY.startsWith('eyJ') ? { Authorization: 'Bearer ' + KEY } : {}), 'Content-Type': 'application/json', ...o.headers } });
  const t = await r.text(); if (!r.ok) throw new Error(`database ${r.status} ${t.slice(0, 200)}`); return t ? JSON.parse(t) : null;
}

/* web push: RFC 8291 encryption and RFC 8292 sender identity, with the built-in crypto only */
const te = new TextEncoder();
const b64 = (b: any) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const un = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const join = (...l: Uint8Array[]) => { const o = new Uint8Array(l.reduce((n, a) => n + a.length, 0)); let i = 0; for (const a of l) { o.set(a, i); i += a.length } return o };
async function hkdf(salt: any, ikm: any, info: any, len: number) {
  const k = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, k, len * 8));
}
async function seal(text: string, p256dh: string, auth: string, pair?: any, salt: any = crypto.getRandomValues(new Uint8Array(16))) {
  const EC = { name: 'ECDH', namedCurve: 'P-256' }, them = un(p256dh);
  pair ||= await crypto.subtle.generateKey(EC, true, ['deriveBits']);
  const us = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', them, EC, false, []) }, pair.privateKey, 256);
  const ikm = await hkdf(un(auth), shared, join(te.encode('WebPush: info\0'), them, us), 32);
  const cek = await hkdf(salt, ikm, te.encode('Content-Encoding: aes128gcm\0'), 16), iv = await hkdf(salt, ikm, te.encode('Content-Encoding: nonce\0'), 12);
  const body = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']), join(te.encode(text), new Uint8Array([2])));
  return join(salt, new Uint8Array([0, 0, 16, 0, us.length]), us, new Uint8Array(body));
}
async function pass(endpoint: string, keys: any) {
  const part = (o: unknown) => b64(te.encode(JSON.stringify(o))), k = await crypto.subtle.importKey('jwk', keys.priv, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const t = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SITE });
  return `vapid t=${t}.${b64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, te.encode(t)))}, k=${keys.pub}`;
}
async function senderKeys() {
  const get = async () => (await rest('push_keys?select=keys'))[0]?.keys;
  const have = await get(); if (have) return have;
  const p = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', p.privateKey);
  await rest('push_keys?on_conflict=only_one', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify({ keys: { pub: b64(await crypto.subtle.exportKey('raw', p.publicKey)), priv: { kty, crv, x, y, d } } }) });
  return await get();
}

const okEndpoint = (e: unknown) => { try { const u = new URL(String(e)); return u.protocol === 'https:' && !u.port && HOSTS.some(h => h.test(u.hostname)) } catch { return false } };
const clean = (s: unknown, n: number) => String(s ?? '').trim().slice(0, n);
const names = (l: any[]) => [...new Set(l.map(s => s.who))].sort();

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  if (req.method !== 'POST') return say(405, { error: 'post only' });
  try {
    const code = req.headers.get('x-planner-code') || '';
    if (!code || !(await rest('planner_code?select=code')).some((c: any) => c.code === code)) return say(403, { error: 'password' });
    const b = await req.json();
    if (b.do === 'hello') return say(200, { key: (await senderKeys()).pub, on: names(await rest('push_subs?select=who')) });
    if (b.do === 'subscribe') {
      const { endpoint, keys } = b.sub || {};
      if (!okEndpoint(endpoint) || String(endpoint).length > 1000 || un(keys.p256dh).length !== 65 || un(keys.auth).length !== 16) return say(400, { error: 'subscription' });
      await rest('push_subs?on_conflict=endpoint', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ endpoint, p256dh: keys.p256dh, auth: keys.auth, who: clean(b.who, 40) || 'Someone' }) });
      return say(200, { on: names(await rest('push_subs?select=who')) });
    }
    if (b.do === 'unsubscribe') { await rest('push_subs?endpoint=eq.' + encodeURIComponent(String(b.endpoint)), { method: 'DELETE' }); return say(200, { on: names(await rest('push_subs?select=who')) }) }
    if (b.do === 'send') {
      const text = clean(b.text, 500), from = clean(b.from, 40) || 'Shreya', id = String(b.id);
      if (!text || !/^[\w-]{8,60}$/.test(id)) return say(400, { error: 'message' });
      const fresh = await rest('planner_docs?on_conflict=collection,id', { method: 'POST', headers: { Prefer: 'resolution=ignore-duplicates,return=representation' }, body: JSON.stringify({ collection: 'notices', id, data: { text, from, at: new Date().toISOString() } }) });
      if (!fresh?.length) return say(200, { sent: 0, who: [], again: true });
      const keys = await senderKeys(), subs = (await rest('push_subs?select=*')).filter((s: any) => s.endpoint !== b.skip), reached: any[] = [];
      let failed = 0;
      await Promise.all(subs.map(async (s: any) => { try {
        const r = await fetch(s.endpoint, { method: 'POST', headers: { Authorization: await pass(s.endpoint, keys), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '172800', Urgency: 'high' }, body: await seal(JSON.stringify({ id, title: from, body: text }), s.p256dh, s.auth) });
        if (r.ok) reached.push(s);
        else if (r.status === 404 || r.status === 410) await rest('push_subs?endpoint=eq.' + encodeURIComponent(s.endpoint), { method: 'DELETE' });
        else { failed++; console.error('push', new URL(s.endpoint).hostname, r.status, (await r.text()).slice(0, 200)) }
      } catch (e) { failed++; console.error('push', String(e)) } }));
      return say(200, { sent: reached.length, failed, who: names(reached) });
    }
    return say(400, { error: 'unknown' });
  } catch (e) { console.error(String(e)); return say(500, { error: 'server' }) }
});
