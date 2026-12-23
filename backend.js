/* Saving. The page talks to a private Supabase database, which only answers when it is sent the family password. */
(() => {
const { url = '', key = '' } = window.PLANNER || {}, base = url.replace(/\/+$/, ''), SK = 'planner-code';
const store = { get: () => { try { return localStorage.getItem(SK) || '' } catch { return '' } }, set: v => { try { v ? localStorage.setItem(SK, v) : localStorage.removeItem(SK) } catch {} } };
const codeIn = s => (String(s).match(/[#&]k=([\w-]{16,})/) || [])[1] || '';
let code = codeIn(location.hash) || store.get(), docs = new Map, seen = {}, subs = [], edits = 0, waiting = null, timer = 0;
if (codeIn(location.hash)) history.replaceState(null, '', location.pathname + '#guests');
async function api(path, o = {}) {
  let r; try { r = await fetch(base + '/rest/v1/' + path, { ...o, headers: { apikey: key, 'x-planner-code': code, 'Content-Type': 'application/json', ...o.headers } }) } catch { throw { code: 'net' } }
  if (!r.ok) throw { code: r.status === 403 || r.status === 401 ? 'invalid_argument' : 'net' };
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
let loaded = false; /* nothing is shown as saved data until the real list has arrived once */
const emit = force => { if (!loaded) return; for (const [c, f] of subs) { const l = [...docs].filter(([k]) => k.startsWith(c + '/')).sort((a, b) => a[0] < b[0] ? -1 : 1), s = JSON.stringify(l);
  if (force || seen[c] !== s) { seen[c] = s; f({ docs: l.map(([k, v]) => ({ id: k.slice(c.length + 1), data: () => v })), metadata: { fromCache: false } }) } } };
async function pull() {
  const start = edits, m = new Map;
  for (let from = 0; ; from += 1000) { const l = await api(`planner_docs?select=collection,id,data&order=collection,id&limit=1000&offset=${from}`); for (const d of l) m.set(d.collection + '/' + d.id, d.data); if (l.length < 1000) break }
  if (start === edits) { const first = !loaded; docs = m; loaded = true; emit(first) } else if (!loaded) return pull() /* a save happened meanwhile: the next check picks everything up */
}
const loop = () => { clearTimeout(timer); if ((!document.hidden || !loaded) && code) pull().catch(() => {}).finally(() => { clearTimeout(timer); timer = setTimeout(loop, loaded ? 10000 : 2000) }) };
document.addEventListener('visibilitychange', loop); addEventListener('online', loop);
const merge = (a, b) => { const o = { ...a }; for (const k in b) o[k] = b[k] && typeof b[k] === 'object' && !Array.isArray(b[k]) && o[k] && typeof o[k] === 'object' ? merge(o[k], b[k]) : b[k]; return o };
const saved = (p, v) => { edits++; v ? docs.set(p, v) : docs.delete(p); emit() };
const db = {
  doc: p => { const [c, id] = [p.slice(0, p.indexOf('/')), p.slice(p.indexOf('/') + 1)]; return {
    set: async v => { edits++; await api('planner_docs?on_conflict=collection,id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({ collection: c, id, data: v }) }); saved(p, v) },
    update: async v => { edits++; await api('rpc/planner_patch', { method: 'POST', body: JSON.stringify({ c, i: id, patch: v }) }); saved(p, merge(docs.get(p) || {}, v)) },
    delete: async () => { edits++; await api(`planner_docs?collection=eq.${encodeURIComponent(c)}&id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' }); saved(p) } } },
  wipe: async (c, l) => { edits++; for (let n = 0; n < l.length; n += 100) { const part = l.slice(n, n + 100);
    await api(`planner_docs?collection=eq.${c}&id=in.(${encodeURIComponent(part.map(i => '"' + i + '"').join(','))})`, { method: 'DELETE' });
    edits++; for (const i of part) docs.delete(c + '/' + i); emit() } },
  bulk: async (c, l) => { edits++; for (let n = 0; n < l.length; n += 200) { const part = l.slice(n, n + 200);
    await api('planner_docs?on_conflict=collection,id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(part.map(([id, data]) => ({ collection: c, id, data }))) });
    edits++; for (const [id, v] of part) docs.set(c + '/' + id, v); emit() } },
  collection: c => ({ onSnapshot: f => { subs.push([c, f]); clearTimeout(waiting); waiting = setTimeout(() => loaded ? emit(true) : loop(), 0); return () => {} } })
};
/* no logins: one password for the family, and this device remembers it */
const check = async c => { const was = code; code = c; try { return await api('rpc/planner_ok', { method: 'POST', body: '{}' }) === true } catch (e) { code = was; throw e } };
function gate(msg) { return new Promise(done => {
  const d = document.createElement('dialog'); d.id = 'gate'; d.setAttribute('aria-labelledby', 'gt');
  d.innerHTML = `<form><img src="img/logo.svg" alt="" width="52" height="52"><h1 id="gt">Varun &amp; Shreya</h1>${base && key ? `<label><span>Password</span><input name="pass" type="password" autocomplete="current-password" autocapitalize="off" spellcheck="false" required></label><p role="alert"></p><button class="wide">Open planner</button>` : '<p role="alert">Not connected yet. Add your Supabase details to config.js.</p>'}</form>`;
  document.body.append(d); d.addEventListener('cancel', e => e.preventDefault()); d.showModal();
  const f = d.firstChild, p = f.querySelector('p'), b = f.querySelector('button'); if (msg) p.textContent = msg;
  f.addEventListener('submit', async e => { e.preventDefault(); if (!b) return; p.textContent = ''; b.disabled = true;
    try { const c = f.pass.value.trim(); if (/^[\x20-\x7e]+$/.test(c) && await check(c)) { store.set(c); d.close(); d.remove(); return done() } p.textContent = 'That password isn\u2019t right. Try again.'; f.pass.select() }
    catch { p.textContent = 'Can\u2019t reach the planner. Check your connection.' } b.disabled = false }) }) }
/* who is using this device: asked once, kept here and in the shared list so reminders can be set per person later */
const NK = 'planner-name', me = () => { try { return localStorage.getItem(NK) || '' } catch { return '' } }; let mine = me();
const tellAll = () => db.doc('people/' + mine.toLowerCase()).set({ name: mine }).catch(() => {});
function askName(again) { return new Promise(done => {
  const d = document.createElement('dialog'); d.id = 'gate'; d.setAttribute('aria-labelledby', 'gt');
  d.innerHTML = `<form><img src="img/logo.svg" alt="" width="52" height="52"><h1 id="gt">What\u2019s your name?</h1><label><span>First name</span><input name="who" autocomplete="given-name" autocapitalize="words" maxlength="40" required></label><p></p><button class="wide">Continue</button></form>`;
  document.body.append(d); if (!again) d.addEventListener('cancel', e => e.preventDefault()); d.addEventListener('close', () => { d.remove(); done() }); d.showModal();
  const f = d.firstChild; f.who.value = mine;
  f.addEventListener('submit', e => { e.preventDefault(); const n = f.who.value.trim().replace(/\s+/g, ' '); if (!n) { f.who.value = ''; return f.who.focus() } mine = n; try { localStorage.setItem(NK, n) } catch {} tellAll(); d.close(); d.remove(); done() }) }) }
const ready = async () => {
  if (!base || !key || !code) await gate('');
  else for (;;) { try { if (await check(code)) store.set(code); else { store.set(''); await gate('The password has changed. Enter the new one.') } break } catch { await new Promise(r => setTimeout(r, 3000)) } }
  if (mine) tellAll(); else await askName();
  const y = document.getElementById('you'), greet = () => { y.textContent = `You\u2019re ${mine}. Change name` }; y.hidden = false; greet(); y.onclick = async () => { await askName(true); greet() };
  const o = document.getElementById('out'); o.hidden = false;
  o.onclick = async () => { const l = location.origin + location.pathname; try { await navigator.clipboard.writeText(l); o.textContent = 'Website link copied' } catch { prompt('Website link', l) } setTimeout(() => o.textContent = 'Copy website link', 2500) } };
addEventListener('hashchange', () => { const c = codeIn(location.hash); if (c) { store.set(c); history.replaceState(null, '', location.pathname + '#guests'); location.reload() } });
/* messages go through the "notify" function in Supabase, which checks the same password */
const notify = async body => { let r; try { r = await fetch(base + '/functions/v1/notify', { method: 'POST', headers: { apikey: key, 'x-planner-code': code, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) } catch { throw { code: 'net' } }
  if (!r.ok) throw { code: r.status === 404 || r.status === 401 ? 'setup' : 'net' }; return r.json() };
/* does this family's RSVP link open? */
const rsvp = async t => { let r; try { r = await fetch(base + '/rest/v1/rpc/rsvp_open', { method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ t }) }) } catch { throw { code: 'net' } }
  if (r.status === 404) throw { code: 'setup' }; if (!r.ok || !await r.json()) throw { code: 'net' } };
window.claude = { rsvp, use: async () => { await ready(); return db }, me: () => mine, notify, refresh: () => pull().catch(() => {}) };
})();
