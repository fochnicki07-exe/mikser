'use strict';
/* CENTRUM OSZCZĘDNOŚCI: wpłaty, wypłaty i oszczędności z kilku firm. Działa offline, synchronizuje się sam. */

/* ───────── Drobiazgi ───────── */
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
const b64 = u => { let s = ''; for (const b of new Uint8Array(u)) s += String.fromCharCode(b); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const iso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addMonths = (ym, n) => { const [y, m] = ym.split('-').map(Number); return iso(new Date(y, m - 1 + n, 1)).slice(0, 7); };
const monthName = (ym, o = { month: 'long', year: 'numeric' }) => day(ym + '-01').toLocaleDateString('pl-PL', o);

const nf2 = new Intl.NumberFormat('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' });
const nf0 = new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 0, useGrouping: 'always' });
let hidden = false;
const plain = g => (g < 0 ? '\u2212' : '') + (g % 100 ? nf2 : nf0).format(Math.abs(g) / 100);
const zl = g => hidden ? '••••' : plain(g) + '\u00a0zł';
const forInput = g => g ? (g % 100 ? (g / 100).toFixed(2).replace('.', ',') : String(g / 100)) : '';

/** „1 234,50", „1234.5", „1.200" → grosze; zła kwota → 0 */
function parseMoney(s) {
  s = String(s).replace(/[\s\u00a0\u202f]|zł/gi, '');
  const cut = Math.max(s.lastIndexOf(','), s.lastIndexOf('.'));
  let whole = s, frac = '';
  if (cut >= 0 && s.length - cut - 1 !== 3) { whole = s.slice(0, cut); frac = s.slice(cut + 1); }
  whole = whole.replace(/[.,]/g, '');
  if (!/^\d{0,10}$/.test(whole) || !/^\d{0,2}$/.test(frac) || !(whole + frac)) return 0;
  return Number(whole || 0) * 100 + Number(frac.padEnd(2, '0'));
}

/* ───────── Dane na urządzeniu ───────── */
const R = new Map();              // id → wpis
let db = null, dev = uid(), conn = null, rev = 0;
const COLORS = ['#1F5FE0', '#E8590C', '#C2186B', '#7B2FF7', '#0E8F63', '#0B86A0', '#B3261E', '#5C6B78', '#9A6A00'];
const SEED = [
  { id: 'a-ekwador', type: 'acc', kind: 'work', name: 'Ekwador', color: '#1F5FE0', ord: 1 },
  { id: 'a-hirpol', type: 'acc', kind: 'work', name: 'Hirpol', color: '#E8590C', ord: 2 },
  { id: 'a-djfabek', type: 'acc', kind: 'work', name: 'DJ Fabek', color: '#C2186B', ord: 3 },
  { id: 'a-error', type: 'acc', kind: 'work', name: 'Error', color: '#7B2FF7', ord: 4 },
  { id: 'a-save', type: 'acc', kind: 'save', name: 'Oszczędności', color: '#9A6A00', ord: 99 },
  ...['Wypłaty pracowników', 'Paliwo i dojazdy', 'Sprzęt', 'Reklama', 'Podatki i ZUS', 'Rachunki', 'Dla mnie', 'Inne']
    .map((name, i) => ({ id: 'c-' + (i + 1), type: 'cat', name, ord: i + 1 })),
].map(r => ({ ...r, t: 1, dev: '' }));

const wrap = q => new Promise((ok, no) => { q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
const done = tx => new Promise((ok, no) => { tx.oncomplete = ok; tx.onerror = tx.onabort = () => no(tx.error); });
async function openDb() {
  const q = indexedDB.open('mikser', 1);
  q.onupgradeneeded = () => { q.result.createObjectStore('recs', { keyPath: 'id' }); q.result.createObjectStore('out'); q.result.createObjectStore('kv'); };
  return wrap(q);
}
const kvGet = async k => db ? wrap(db.transaction('kv').objectStore('kv').get(k)) : undefined;
async function kvSet(k, v) { if (!db) return; const tx = db.transaction('kv', 'readwrite'); v === undefined ? tx.objectStore('kv').delete(k) : tx.objectStore('kv').put(v, k); return done(tx); }

const tabs = 'BroadcastChannel' in self ? new BroadcastChannel('mikser') : null;
if (tabs) tabs.onmessage = async e => { if (e.data === 'data') { await load(); render(true); } if (e.data === 'conn') location.reload(); };

const newer = (a, b) => !b || a.t > b.t || (a.t === b.t && a.dev > b.dev);

/** Zapis lokalny: od razu na ekran i do pamięci, potem w tle do chmury. */
async function save(...recs) {
  recs = recs.map(r => ({ ...r, t: Math.max(Date.now(), (R.get(r.id)?.t || 0) + 1), dev }));
  recs.forEach(r => R.set(r.id, r));
  render();
  if (db) try {
    const tx = db.transaction(['recs', 'out'], 'readwrite');
    recs.forEach(r => { tx.objectStore('recs').put(r); tx.objectStore('out').put(1, r.id); });
    await done(tx);
    tabs?.postMessage('data');
  } catch (e) { toast('Nie udało się zapisać na urządzeniu. Sprawdź, czy masz wolne miejsce.'); return; }
  syncSoon(300);
}
const remove = (...recs) => save(...recs.map(r => ({ id: r.id, type: r.type, del: 1 })));

/** Wpisy z chmury lub kopii: wygrywa nowsza wersja. sent = id → t wysłanych. */
async function merge(incoming, { sent = new Map(), newRev, queue = false } = {}) {
  const changed = [];
  if (!db) { incoming.forEach(r => { if (newer(r, R.get(r.id))) { R.set(r.id, r); changed.push(r.id); } }); return changed.length; }
  const tx = db.transaction(['recs', 'out', 'kv'], 'readwrite');
  const recs = tx.objectStore('recs'), out = tx.objectStore('out');
  for (const r of incoming) {
    const cur = await wrap(recs.get(r.id));
    if (newer(r, cur)) { recs.put(r); queue ? out.put(1, r.id) : out.delete(r.id); R.set(r.id, r); changed.push(r.id); }
  }
  for (const [id, t] of sent) { const cur = await wrap(recs.get(id)); if (cur && cur.t === t) out.delete(id); }
  if (newRev !== undefined) tx.objectStore('kv').put(newRev, 'rev');
  await done(tx);
  if (changed.length) tabs?.postMessage('data');
  return changed.length;
}
async function load() {
  if (!db) return;
  const all = await wrap(db.transaction('recs').objectStore('recs').getAll());
  all.forEach(r => R.set(r.id, r.color === '#F2B705' ? { ...r, color: '#9A6A00' } : r));
}
/** Wpis z pliku lub sieci: tylko znane pola i typy. */
function clean(r) {
  if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !/^[\w-]{1,60}$/.test(r.id) || !(r.t > 0) || !['acc', 'cat', 'tx', 'pin'].includes(r.type)) return null;
  const o = { id: r.id, type: r.type, t: Number(r.t), dev: String(r.dev || '').slice(0, 40) };
  if (r.del) return { ...o, del: 1 };
  const str = (k, n) => { if (r[k]) o[k] = String(r[k]).slice(0, n); };
  const int = k => { if (Number.isSafeInteger(r[k]) && r[k] >= 0) o[k] = r[k]; };
  if (r.type === 'pin') return [r.salt, r.hash].every(x => /^[A-Za-z0-9+/=]{20,60}$/.test(x || '')) ? { ...o, salt: r.salt, hash: r.hash } : null;
  if (r.type === 'tx') {
    if (!['in', 'out', 'move'].includes(r.kind) || !Number.isSafeInteger(r.amt) || r.amt <= 0 || !/^\d{4}-\d\d-\d\d$/.test(r.date)) return null;
    Object.assign(o, { kind: r.kind, amt: r.amt, date: r.date });
    str('from', 60); str('to', 60); str('cat', 60); str('who', 80); str('note', 300); str('link', 60); int('made');
  } else {
    str('name', 60); int('ord');
    if (!o.name) return null;
    if (r.type === 'acc') { o.kind = r.kind === 'save' ? 'save' : 'work'; o.color = /^#[0-9a-f]{6}$/i.test(r.color) ? r.color : COLORS[0]; int('put'); int('goal'); int('start'); if (r.lock) o.lock = 1; if (r.arch) o.arch = 1; }
  }
  return o;
}

/* ───────── Synchronizacja ───────── */
let sync = { st: 'none', at: 0, msg: '' }, nextSync = 0, fails = 0, lastTouch = Date.now();
const okUrl = u => { try { const x = new URL(u); return x.origin === location.origin || (x.origin === 'https://script.google.com' && x.pathname.endsWith('/exec')); } catch { return false; } };

async function call(url, body) {
  const ac = new AbortController(), tm = setTimeout(() => ac.abort(), 45000);
  let text;
  try { text = await (await fetch(url, { method: 'POST', body: JSON.stringify(body), signal: ac.signal, credentials: 'omit' })).text(); }
  catch { throw { code: 'net' }; } finally { clearTimeout(tm); }
  let j; try { j = JSON.parse(text); } catch { throw { code: 'html' }; }
  if (!j.ok) throw { code: j.err || 'server', msg: j.msg };
  return j;
}
const ERR = {
  net: 'Nie ma połączenia ze skrytką. Zmiany są zapisane tutaj i wyślą się same, gdy wróci internet.',
  html: 'Pod tym adresem nie odpowiada skrytka. Sprawdź, czy we wdrożeniu jest „Kto ma dostęp: Każdy” i czy adres kończy się na /exec.',
  auth: 'To hasło nie pasuje do Twojej skrytki.',
  taken: 'Hasło ustawiono już na innym urządzeniu. Spróbuj jeszcze raz i wpisz tamto hasło.',
  empty: 'Skrytka jest pusta i nie ma hasła. Połącz się z nią od nowa.',
};
const errText = e => ERR[e.code] || 'Skrytka zgłosiła błąd: ' + (e.msg || e.code || e.message || e);

async function derive(pass, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: 600000 }, base, 512);
  return { key: await crypto.subtle.importKey('raw', bits.slice(0, 32), 'AES-GCM', false, ['encrypt', 'decrypt']), auth: b64(bits.slice(32)) };
}
async function seal(key, rec) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv: b64(iv), ct: b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(rec)))) };
}
async function unseal(key, x) {
  try { return clean(JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(x.iv) }, key, unb64(x.ct))))); } catch { return null; }
}
async function queueAll() {
  const tx = db.transaction(['recs', 'out'], 'readwrite');
  for (const id of await wrap(tx.objectStore('recs').getAllKeys())) tx.objectStore('out').put(1, id);
  return done(tx);
}
const waiting = async () => db ? wrap(db.transaction('out').objectStore('out').count()) : 0;

async function runSync() {
  if (!conn || !db) return;
  setSync('busy');
  let changed = 0;
  try {
    for (let guard = 0; guard < 500; guard++) {
      rev = (await kvGet('rev')) || 0;
      const ids = await wrap(db.transaction('out').objectStore('out').getAllKeys(null, 100));
      const recs = (await Promise.all(ids.map(id => wrap(db.transaction('recs').objectStore('recs').get(id))))).filter(Boolean);
      const push = await Promise.all(recs.map(r => seal(conn.key, r)));
      const res = await call(conn.url, { a: 'sync', auth: conn.auth, since: rev, push });
      if (res.reset) { await kvSet('rev', 0); await queueAll(); continue; }
      const got = (await Promise.all(res.items.map(x => x && unseal(conn.key, x)))).filter(Boolean);
      changed += await merge(got, { sent: new Map(recs.map(r => [r.id, r.t])), newRev: res.rev });
      if (!res.more && !(await waiting())) break;
    }
    fails = 0; setSync('ok'); sync.at = Date.now();
  } catch (e) {
    fails++; console.warn('sync', e);
    setSync(e.code === 'net' ? 'off' : 'err', errText(e));
  }
  if (changed) render(true);
}
async function syncNow() {
  if (!conn) return;
  nextSync = Infinity;
  const job = async lock => { if (lock) await runSync(); };
  try { navigator.locks ? await navigator.locks.request('mikser-sync', { ifAvailable: true }, job) : await job(true); }
  finally {
    const idle = Date.now() - lastTouch > 120000;
    const pause = fails ? Math.min(60000, 5000 * 2 ** fails) : idle ? 20000 : 6000;
    nextSync = syncAgain ? 0 : Date.now() + pause; syncAgain = false;
  }
}
let syncAgain = false;
function syncSoon(ms = 0) { if (nextSync === Infinity) syncAgain = true; else nextSync = Date.now() + ms; }
setInterval(() => { if (conn && !document.hidden && Date.now() >= nextSync) syncNow(); }, 250);
addEventListener('online', () => { fails = 0; syncSoon(); });
addEventListener('offline', () => conn && setSync('off', ERR.net));
document.addEventListener('visibilitychange', () => { if (!document.hidden) { checkLock(); lastTouch = Date.now(); syncSoon(); } });
for (const ev of ['pointerdown', 'keydown', 'wheel', 'touchmove']) addEventListener(ev, () => { checkLock(); lastTouch = Date.now(); if (!locked) seen(); }, { passive: true, capture: true });

/* ───────── PIN i blokada po 10 minutach ───────── */
const LOCK_MS = 10 * 60 * 1000, ls = (k, v) => { try { if (v === undefined) return localStorage.getItem('centrum-' + k); localStorage.setItem('centrum-' + k, v); } catch { return null; } };
let locked = false, typed = '', pinBusy = false, seenAt = 0, afterUnlock = null;
const pinRec = () => { const p = R.get('pin'); return p && !p.del ? p : null; };
function seen(force) { const n = Date.now(); if (force || n - seenAt > 5000) { seenAt = n; ls('seen', n); } }
function checkLock() {
  if (locked || !pinRec()) return;
  const idle = Date.now() - Math.max(Number(ls('seen')) || 0, seenAt);
  if (ls('locked') === '1' || idle >= LOCK_MS || idle < -60000) lockNow();
}
function lockNow() { if (!pinRec()) return; locked = true; typed = ''; ls('locked', '1'); closeSheet(); $('#toast').className = ''; render(); }
function unlock() { locked = false; typed = ''; ls('locked', '0'); ls('fail', '0'); ls('until', '0'); seen(true); render(); if (afterUnlock) { const f = afterUnlock; afterUnlock = null; f(); } }
setInterval(checkLock, 5000);
addEventListener('storage', e => { if (e.key === 'centrum-locked') { if (e.newValue === '1') checkLock(); else if (locked) unlock(); } });
async function pinHash(pin, salt) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(salt), iterations: 300000 }, k, 256));
}
const pinWait = () => Math.ceil((Number(ls('until')) - Date.now()) / 1000);
/** true, gdy PIN pasuje; po 5 pomyłkach przerwa, za każdym razem dłuższa */
async function pinOk(pin) {
  const p = pinRec(); if (!p) return true;
  if (pinWait() > 0) return false;
  if (await pinHash(pin, p.salt) === p.hash) { ls('fail', '0'); return true; }
  const n = (Number(ls('fail')) || 0) + 1; ls('fail', n);
  if (n >= 5) ls('until', Date.now() + Math.min(900, 30 * 2 ** (n - 5)) * 1000);
  return false;
}
function vLock(msg = '') {
  const w = pinWait();
  return `<div class="lock"><div class="lk">${ICON.lock}</div><h1>Wpisz PIN</h1><p role="status" class="${msg || w > 0 ? 'neg' : ''}">${w > 0 ? `Za dużo prób. Spróbuj za ${w} s.` : msg || 'Pulpit jest zablokowany.'}</p>
    <div class="dots" role="img" aria-label="Wpisane cyfry: ${typed.length} z 4">${[0, 1, 2, 3].map(i => `<i class="${i < typed.length ? 'on' : ''}"></i>`).join('')}</div>
    <div class="keys">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-key="${n}">${n}</button>`).join('')}<span></span><button data-key="0">0</button><button data-key="x" aria-label="Usuń cyfrę">${ICON.prev}</button></div>
    <button class="link" data-act="forgot">Nie pamiętam PIN-u</button></div>`;
}
const paintLock = msg => { $('#main').innerHTML = vLock(msg); };
async function key(k) {
  if (!locked || pinBusy || sheet.open) return;
  if (pinWait() > 0) return paintLock();
  if (k === 'x') { typed = typed.slice(0, -1); return paintLock(); }
  if (typed.length < 4) typed += k;
  paintLock();
  if (typed.length < 4) return;
  pinBusy = true; const ok = await pinOk(typed); pinBusy = false;
  if (ok) unlock(); else { typed = ''; paintLock('Zły PIN. Spróbuj jeszcze raz.'); }
}
document.addEventListener('keydown', e => { if (locked && !e.ctrlKey && !e.metaKey && !e.altKey) { if (/^\d$/.test(e.key)) { e.preventDefault(); key(e.key); } else if (e.key === 'Backspace' && !sheet.open) key('x'); } });
setInterval(() => { if (locked && !sheet.open && Number(ls('until')) > 0) { if (pinWait() <= 0) ls('until', '0'); paintLock(); } }, 1000);

const pinFld = (n, t) => `<label class="fld"><span>${t}</span><input name="${n}" type="password" inputmode="numeric" maxlength="4" autocomplete="off"></label>`;
function pinForm() {
  if (!conn) return toast('Najpierw włącz synchronizację. Dzięki niej odzyskasz dostęp, gdy zapomnisz PIN-u.');
  const has = !!pinRec();
  openSheet(`<form method="dialog" data-f="pin" novalidate>${head(has ? 'Zmień PIN' : 'Ustaw PIN')}<p>4 cyfry. Ten sam PIN zadziała na wszystkich Twoich urządzeniach.</p>${has ? pinFld('old', 'Obecny PIN') : ''}${pinFld('n1', 'Nowy PIN')}${pinFld('n2', 'Powtórz nowy PIN')}<p class="warn" role="alert"></p><div class="btns end"><button class="main">Zapisz PIN</button></div></form>`);
  $('input', sheet).focus();
  onOk = () => busy(async () => {
    const a = val('n1');
    if (!/^\d{4}$/.test(a)) return bad('PIN musi mieć dokładnie 4 cyfry.', 'n1');
    if (a !== val('n2')) return bad('Te dwa PIN-y się różnią.', 'n2');
    if (has && !await pinOk(val('old'))) return bad(pinWait() > 0 ? `Za dużo prób. Spróbuj za ${pinWait()} s.` : 'Obecny PIN się nie zgadza.', 'old');
    const salt = b64(crypto.getRandomValues(new Uint8Array(16))), hash = await pinHash(a, salt);
    ls('locked', '0'); seen(true); closeSheet(); save({ id: 'pin', type: 'pin', salt, hash }); toast('PIN ustawiony. Pulpit zablokuje się po 10 minutach.');
  });
}
function pinOff() {
  openSheet(`<form method="dialog" data-f="pin" novalidate>${head('Wyłącz PIN')}<p>Pulpit przestanie się blokować na wszystkich urządzeniach.</p>${pinFld('old', 'Obecny PIN')}<p class="warn" role="alert"></p><div class="btns end"><button class="main">Wyłącz PIN</button></div></form>`);
  fld('old').focus();
  onOk = () => busy(async () => { if (!await pinOk(val('old'))) return bad(pinWait() > 0 ? `Za dużo prób. Spróbuj za ${pinWait()} s.` : 'PIN się nie zgadza.', 'old'); closeSheet(); remove(R.get('pin')); toast('PIN wyłączony.'); });
}
function forgotPin() {
  openSheet(`<form method="dialog" data-f="pin" novalidate>${head('Nie pamiętasz PIN-u?')}<p>Wpisz hasło do synchronizacji, to długie. Usunę stary PIN i ustawisz nowy. Potrzebny jest internet.</p><label class="fld"><span>Hasło</span><input name="p1" type="password" autocomplete="current-password"></label><p class="warn" role="alert"></p><div class="btns end"><button class="main">Odblokuj</button></div></form>`);
  fld('p1').focus();
  onOk = () => busy(async () => {
    if (!conn) return bad('To urządzenie nie jest połączone ze skrytką, więc nie mogę sprawdzić hasła.');
    if (!val('p1')) return bad('Wpisz hasło.', 'p1');
    let m; try { m = await call(conn.url, { a: 'meta' }); } catch { return bad('Nie ma połączenia ze skrytką. Sprawdź internet i spróbuj jeszcze raz.'); }
    if ((await derive(val('p1'), m.salt)).auth !== conn.auth) return bad('To hasło nie pasuje.', 'p1');
    closeSheet(); const p = R.get('pin'); unlock(); if (p) remove(p); pinForm();
  });
}
function setSync(st, msg = '') { const was = sync.st; sync.st = st; sync.msg = msg; if (was !== st) paintSync(); }

async function connect(url, pass, fresh, salt) {
  const k = await derive(pass, salt);
  if (fresh) await call(url, { a: 'init', salt, auth: k.auth });
  else await call(url, { a: 'sync', auth: k.auth, since: 0, push: [] });
  await kvSet('rev', 0); await queueAll();
  conn = { url, ...k };
  await kvSet('conn', conn);
  fails = 0; syncSoon();
}

/* ───────── Liczenie ───────── */
const all = type => [...R.values()].filter(r => r.type === type && !r.del);
const byOrd = (a, b) => (a.ord || 0) - (b.ord || 0) || a.name.localeCompare(b.name, 'pl');
const accs = (kind, arch) => all('acc').filter(a => (!kind || a.kind === kind) && (arch || !a.arch)).sort((a, b) => (a.kind === 'save') - (b.kind === 'save') || byOrd(a, b));
const cats = () => all('cat').sort(byOrd);
const txs = () => all('tx').sort((a, b) => b.date.localeCompare(a.date) || (b.made || 0) - (a.made || 0));
const live = id => { const r = R.get(id); return r && !r.del ? r : null; };
const accName = id => live(id)?.name || 'Usunięte miejsce';
const accColor = id => live(id)?.color || '#5C6B78';
const catName = id => live(id)?.name || 'Bez kategorii';
function balances() {
  const b = new Map(all('acc').map(a => [a.id, a.start || 0]));
  for (const x of all('tx')) {
    if (x.to && b.has(x.to)) b.set(x.to, b.get(x.to) + x.amt);
    if (x.from && b.has(x.from)) b.set(x.from, b.get(x.from) - x.amt);
  }
  return b;
}
const isSave = id => live(id)?.kind === 'save';
const sum = (list, f) => list.reduce((s, x) => s + f(x), 0);
function totals(list) {
  return {
    in: sum(list, x => x.kind === 'in' ? x.amt : 0),
    out: sum(list, x => x.kind === 'out' ? x.amt : 0),
    saved: sum(list, x => x.kind === 'move' ? (isSave(x.to) ? x.amt : 0) - (isSave(x.from) ? x.amt : 0) : 0),
  };
}

/* ───────── Ekrany ───────── */
const VIEWS = { mix: 'Pulpit', hist: 'Historia', out: 'Wydatki', save: 'Oszczędności', set: 'Ustawienia' };
let view = 'mix', month = iso().slice(0, 7), stat = '', hist = { q: '', acc: '', kind: '', cat: '', n: 80 };
const I = p => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const ICON = {
  mix: I('<path d="M4 10.500 12 4l8 6.500V20h-5v-6H9v6H4z"/>'),
  kin: I('<path d="M12 5v14M6 13l6 6 6-6"/>'),
  kout: I('<path d="M12 19V5M6 11l6-6 6 6"/>'),
  kmove: I('<path d="M4 9h15l-4-4M20 15H5l4 4"/>'),
  hist: I('<path d="M4 6h16M4 12h16M4 18h10"/>'),
  out: I('<path d="M5 20V10M12 20V4M19 20v-7"/>'),
  save: I('<circle cx="12" cy="12" r="8.500"/><path d="M9 15.500h6M9 15.500l5-7H9"/>'),
  set: I('<path d="M4 7h9M18 7h2M4 17h2M11 17h9"/><circle cx="15.500" cy="7" r="2.500"/><circle cx="8.500" cy="17" r="2.500"/>'),
  plus: I('<path d="M12 5v14M5 12h14"/>'),
  eye: I('<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12z"/><circle class="f" cx="12" cy="12" r="3"/>'),
  eyeoff: I('<path d="M2.500 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM4 20 20 4"/>'),
  lock: I('<rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  x: I('<path d="M6 6l12 12M18 6 6 18"/>'),
  prev: I('<path d="M15 5l-7 7 7 7"/>'), next: I('<path d="M9 5l7 7-7 7"/>'),
};

function go(v) { view = v; hist.n = 80; render(); scrollTo(0, 0); $('#main').focus({ preventScroll: true }); }

/** soft = odświeżenie z sieci; nie przerywa pisania w polu */
function render(soft) {
  if (soft && $('#main').contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) { stale = true; return; }
  stale = false;
  if (locked && !pinRec()) { locked = false; ls('locked', '0'); }
  document.body.classList.toggle('locked', locked);
  if (locked) { $('#nav').innerHTML = $('#top').innerHTML = ''; if (!soft || !$('.lock')) paintLock(); return; }
  const tab = v => `<button data-go="${v}" ${view === v ? 'aria-current="page"' : ''}>${ICON[v]}<span>${VIEWS[v]}</span></button>`;
  $('#nav').innerHTML = `<b class="brand">Centrum oszczędności</b>${tab('mix')}${tab('hist')}<button class="add" data-form="in" aria-label="Dodaj operację">${ICON.plus}<span>Dodaj</span></button>${tab('out')}${tab('save')}${tab('set')}`;
  $('#top').innerHTML = `<h1>${VIEWS[view]}</h1><button id="sync" data-act="sync"></button>
    <button class="ico" data-act="hide" aria-label="${hidden ? 'Pokaż kwoty' : 'Ukryj kwoty'}" title="${hidden ? 'Pokaż kwoty' : 'Ukryj kwoty'}">${hidden ? ICON.eyeoff : ICON.eye}</button>
    ${pinRec() ? `<button class="ico" data-act="lock" aria-label="Zablokuj teraz" title="Zablokuj teraz">${ICON.lock}</button>` : ''}<button class="ico gear" data-go="set" aria-label="Ustawienia">${ICON.set}</button>`;
  $('#main').innerHTML = { mix: vMix, hist: vHist, out: vOut, save: vSave, set: vSet }[view]();
  if (view === 'hist') paintHist();
  paintSync();
}
let stale = false;
document.addEventListener('focusout', () => setTimeout(() => stale && render(true), 0));

function paintSync() {
  const el = $('#sync'); if (!el) return;
  const T = { none: 'Tylko tutaj', busy: 'Synchronizuję', ok: 'Aktualne', off: 'Offline', err: 'Błąd' };
  if (!(sync.st === 'busy' && el.dataset.st === 'ok')) { el.dataset.st = sync.st; el.textContent = T[sync.st]; }
  el.title = sync.msg || T[sync.st]; el.setAttribute('aria-label', 'Synchronizacja: ' + T[sync.st]);
}

/* Pulpit: suma, konta, miesiąc, ostatnie operacje */
const initials = n => n.trim().split(/\s+/).slice(0, 2).map(w => [...w][0]).join('').toLocaleUpperCase('pl');
function vMix() {
  const b = balances(), firms = accs('work'), pots = accs('save'), free = pots.filter(a => !a.lock), locked = pots.filter(a => a.lock);
  const part = f => sum(accs().filter(f), a => b.get(a.id)), total = part(() => true), away = accs('', 1).some(a => a.arch);
  const owe = accs('save', 1).filter(a => a.lock && a.goal > b.get(a.id)), left = a => a.goal - b.get(a.id);
  const saved = part(a => a.kind === 'save' && !a.lock), safe = part(a => a.kind === 'save' && a.lock);
  const now = txs().filter(x => x.date.startsWith(iso().slice(0, 7))), m = totals(now), name = monthName(iso().slice(0, 7), { month: 'long' });
  const line = a => {
    const v = b.get(a.id), inn = sum(now, x => x.kind === 'in' && x.to === a.id ? x.amt : 0), miss = Math.max(0, (a.goal || 0) - v);
    const sub = a.kind === 'work' ? (inn ? `W tym mies. +${zl(inn)}` : 'W tym mies. bez wpłat') : a.lock ? (miss ? `Do oddania ${zl(miss)}` : 'Nie ruszać') : a.goal ? (miss ? `Brakuje ${zl(miss)} do celu` : 'Cel osiągnięty') : 'Bez ustalonego celu';
    return `<li class="acc"><button class="open" data-chan="${a.id}"><i class="ava" style="--c:${a.color}">${a.lock ? ICON.lock : esc(initials(a.name))}</i><span class="nm"><b>${esc(a.name)}</b><small>${sub}</small></span><strong class="bal ${v < 0 ? 'neg' : ''}">${zl(v)}</strong></button>
      <span class="do"><button data-form="in" data-a="${a.id}" aria-label="Wpłać: ${esc(a.name)}">Wpłać</button><button data-form="out" data-a="${a.id}" aria-label="Wypłać: ${esc(a.name)}">Wypłać</button></span></li>`;
  };
  const block = (title, list, tot, add) => list.length ? `<section class="card"><header><h2>${title}</h2><b>${zl(tot)}</b></header><ul>${list.map(line).join('')}</ul>${add}</section>` : '';
  const last = txs().slice(0, 7);
  return `<section class="total"><p>Masz razem</p><strong class="${total < 0 ? 'neg' : ''}">${zl(total)}</strong>${away ? '<button class="link" data-go="set">Bez schowanych kont</button>' : ''}
      <div class="acts"><button class="main" data-form="in">Wpłać</button><button data-form="out">Wypłać</button><button data-form="move">Przenieś</button></div></section>
    ${conn && !pinRec() ? '<button class="tipbar" data-act="setpin">' + ICON.lock + '<span><b>Ustaw PIN</b><small>Pulpit zablokuje się sam po 10 minutach</small></span></button>' : ''}
    ${owe.length ? `<section class="card owe"><header><h2>Do oddania</h2><b>${zl(sum(owe, left))}</b></header><ul>${owe.map(a => `<li class="acc"><span class="nm"><b>${esc(a.name)}</b><small>Zostało z ${zl(a.goal)}</small></span><strong class="bal">${zl(left(a))}</strong><button class="pay" data-form="move" data-to="${a.id}" aria-label="Oddaj: ${esc(a.name)}">Oddaj</button></li>`).join('')}</ul></section>` : ''}
    <div class="cols2"><div>${block('Firmy', firms, total - saved - safe, '<button class="addrow" data-acc="work">Dodaj firmę</button>')}
      ${block('Oszczędności', free, saved, '<button class="addrow" data-acc="save">Dodaj cel</button>')}${block('Nietykalne', locked, safe, '')}</div>
    <div><section class="card"><header><h2>${name.replace(/^./, c => c.toUpperCase())}</h2></header><dl class="tri"><div><dt>Przyszło</dt><dd>${zl(m.in)}</dd></div><div><dt>Wydane</dt><dd>${zl(m.out)}</dd></div><div><dt>Odłożone</dt><dd class="${m.saved < 0 ? 'neg' : ''}">${zl(m.saved)}</dd></div></dl></section>
      <section class="card"><header><h2>Ostatnie operacje</h2>${last.length ? '<button class="link" data-go="hist">Cała historia</button>' : ''}</header>${last.length ? `<ul class="ops">${last.map(x => row(x, true)).join('')}</ul>`
      : '<div class="empty"><p>Nie ma jeszcze żadnej operacji. Zacznij od pierwszej wpłaty.</p></div>'}</section></div></div>`;
}

function row(x, withDate) {
  const who = x.who ? `, ${esc(x.who)}` : '', d = withDate ? relDay(x.date) + (x.note ? ': ' : '') : '';
  const t = x.kind === 'in' ? `Wpłata, ${esc(accName(x.to))}` : x.kind === 'out' ? `${esc(catName(x.cat))}${who}` : `${esc(accName(x.from))} na ${esc(accName(x.to))}`;
  const s = [d + esc(x.note || ''), x.kind === 'out' ? 'z: ' + esc(accName(x.from)) : '', x.link ? 'odłożone z wpłaty' : ''].filter(Boolean).join(', ');
  return `<li><button data-edit="${x.id}"><i class="${x.kind}">${ICON['k' + x.kind]}</i><span><b>${t}</b>${s ? `<small>${s}</small>` : ''}</span><em class="${x.kind}">${hidden ? '' : x.kind === 'in' ? '+' : x.kind === 'out' ? '−' : ''}${zl(x.amt)}</em></button></li>`;
}
function relDay(s) {
  const n = Math.round((day(iso()) - day(s)) / 864e5);
  return n === 0 ? 'Dziś' : n === 1 ? 'Wczoraj' : day(s).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', ...(s.slice(0, 4) === iso().slice(0, 4) ? {} : { year: 'numeric' }) });
}

const opt = (v, t, cur) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(t)}</option>`;
function vHist() {
  return `<div class="filters"><input type="search" data-hist="q" value="${esc(hist.q)}" placeholder="Szukaj: osoba, notatka, kategoria" aria-label="Szukaj w historii">
    <select data-hist="acc" aria-label="Firma">${opt('', 'Wszystkie firmy', hist.acc)}${accs('', 1).map(a => opt(a.id, a.name, hist.acc)).join('')}</select>
    <select data-hist="kind" aria-label="Rodzaj">${opt('', 'Wszystko', hist.kind)}${opt('in', 'Wpłaty', hist.kind)}${opt('out', 'Wypłaty', hist.kind)}${opt('move', 'Przeniesienia', hist.kind)}</select>
    <select data-hist="cat" aria-label="Na co">${opt('', 'Na co: wszystko', hist.cat)}${cats().map(c => opt(c.id, c.name, hist.cat)).join('')}</select></div><div id="list"></div>`;
}
function paintHist() {
  const q = hist.q.trim().toLocaleLowerCase('pl');
  const list = txs().filter(x => (!hist.acc || x.from === hist.acc || x.to === hist.acc) && (!hist.kind || x.kind === hist.kind) && (!hist.cat || x.cat === hist.cat)
    && (!q || [x.note, x.who, x.cat && catName(x.cat), x.from && accName(x.from), x.to && accName(x.to), forInput(x.amt)].join(' ').toLocaleLowerCase('pl').includes(q)));
  const groups = new Map();
  list.slice(0, hist.n).forEach(x => groups.set(x.date, [...(groups.get(x.date) || []), x]));
  $('#list').innerHTML = list.length ? [...groups].map(([d, xs]) => `<section class="dayg"><h2>${relDay(d)}</h2><ul class="ops">${xs.map(x => row(x)).join('')}</ul></section>`).join('')
    + (list.length > hist.n ? `<button class="link" data-act="more">Pokaż starsze</button>` : '')
    : `<div class="empty"><p>${all('tx').length ? 'Nic nie pasuje do tych filtrów.' : 'Tu pojawi się każda wpłata, wypłata i przeniesienie.'}</p></div>`;
}

const pickMonth = () => `<div class="month"><button class="ico" data-month="-1" aria-label="Poprzedni miesiąc">${ICON.prev}</button><b>${monthName(month)}</b><button class="ico" data-month="1" aria-label="Następny miesiąc">${ICON.next}</button></div>`;
function vOut() {
  const inM = txs().filter(x => x.date.startsWith(month)), outs = inM.filter(x => x.kind === 'out' && (!stat || x.from === stat)), tot = sum(outs, x => x.amt);
  const group = f => { const m = new Map(); outs.forEach(x => { const k = f(x); if (k) m.set(k, (m.get(k) || 0) + x.amt); }); return [...m].sort((a, b) => b[1] - a[1]); };
  const bars = (g, name, act) => { const mx = g[0]?.[1] || 1; return `<ul class="bars">${g.map(([k, v]) => `<li><button ${act(k)}><span>${esc(name(k))}</span><b>${zl(v)}</b><small>${Math.round(v / tot * 100)}%</small><i style="width:${v / mx * 100}%"></i></button></li>`).join('')}</ul>`; };
  const byCat = group(x => x.cat || '-'), byWho = group(x => x.who);
  const firms = accs('work', 1).map(a => ({ a, i: sum(inM, x => x.kind === 'in' && x.to === a.id ? x.amt : 0), o: sum(inM, x => x.kind === 'out' && x.from === a.id ? x.amt : 0) })).filter(f => f.i || f.o).sort((p, q) => (q.i - q.o) - (p.i - p.o));
  const six = [...Array(6)].map((_, i) => addMonths(month, i - 5)).map(ym => ({ ym, ...totals(txs().filter(x => x.date.startsWith(ym))) }));
  const mx = Math.max(1, ...six.flatMap(s => [s.in, s.out]));
  return `<div class="statbar">${pickMonth()}<select data-stat aria-label="Firma">${opt('', 'Wszystkie firmy', stat)}${accs('', 1).map(a => opt(a.id, a.name, stat)).join('')}</select></div>
    <section><h2>Na co poszło ${zl(tot)}</h2>${byCat.length ? bars(byCat, catName, k => `data-tohist="cat" data-v="${esc(k)}"`) : `<div class="empty"><p>W tym miesiącu nie ma tu żadnych wypłat.</p><button class="main" data-form="out">Dodaj wypłatę</button></div>`}</section>
    ${byWho.length ? `<section><h2>Komu</h2>${bars(byWho, k => k, k => `data-tohist="q" data-v="${esc(k)}"`)}</section>` : ''}
    ${firms.length ? `<section><h2>Ile zostało z każdej firmy</h2><div class="scroll"><table><thead><tr><th>Firma</th><th>Przyszło</th><th>Koszty</th><th>Zysk</th></tr></thead><tbody>${firms.map(f => `<tr><td><i class="dot" style="--c:${f.a.color}"></i>${esc(f.a.name)}</td><td>${zl(f.i)}</td><td>${zl(f.o)}</td><td class="${f.i - f.o < 0 ? 'neg' : ''}"><b>${zl(f.i - f.o)}</b></td></tr>`).join('')}</tbody></table></div></section>` : ''}
    <section><h2>Ostatnie pół roku</h2><div class="key"><span class="ki">Przyszło</span><span class="ko">Wydane</span></div>
      <div class="six">${six.map(s => `<button data-setmonth="${s.ym}" ${s.ym === month ? 'aria-current="true"' : ''} aria-label="${monthName(s.ym)}: przyszło ${zl(s.in)}, wydane ${zl(s.out)}" title="Przyszło ${zl(s.in)}, wydane ${zl(s.out)}"><span><i class="ki" style="height:${s.in / mx * 100}%"></i><i class="ko" style="height:${s.out / mx * 100}%"></i></span>${monthName(s.ym, { month: 'short' })}</button>`).join('')}</div></section>`;
}

function vSave() {
  const b = balances(), list = accs('save'), since = iso(new Date(Date.now() - 90 * 864e5));
  const pots = list.map(a => {
    const v = b.get(a.id), p = a.goal ? clamp(v / a.goal * 100, 0, 100) : 0;
    const mine = txs().filter(x => x.date >= since && (x.to === a.id || x.from === a.id));
    const first = mine.length ? mine[mine.length - 1].date : iso(), months = clamp((day(iso()) - day(first)) / 864e5 / 30, 1, 3);
    const pace = sum(mine, x => x.to === a.id ? x.amt : -x.amt) / months;
    const n = a.goal && v < a.goal && pace > 0 ? Math.ceil((a.goal - v) / pace) : 0;
    const say = !a.goal ? '' : v >= a.goal ? (a.lock ? 'Pełna kwota jest na miejscu.' : 'Cel osiągnięty.') : `${a.lock ? 'Do oddania' : 'Brakuje'} ${zl(a.goal - v)}.` + (n && n < 120 && !hidden ? ` W obecnym tempie: ${monthName(addMonths(iso().slice(0, 7), n))}.` : '');
    return `<article class="pot" style="--c:${a.color}"><header><h2>${a.lock ? ICON.lock : ''}${esc(a.name)}</h2><button class="link" data-acc="${a.id}">Zmień</button></header>
      <strong class="${v < 0 ? 'neg' : ''}">${zl(v)}</strong>${a.goal ? `<div class="goal" role="img" aria-label="${Math.round(p)}% celu"><i style="width:${p}%"></i></div><p>${Math.round(p)}% z ${zl(a.goal)}. ${say}</p>` : `<p>Ustaw kwotę celu, a pokażę, kiedy ją uzbierasz.</p>`}
      <div class="quick"><button data-form="move" data-to="${a.id}">${a.lock ? (a.goal > v ? 'Oddaj' : 'Dopłać') : 'Odłóż'}</button><button data-form="out" data-a="${a.id}">Wydaj</button></div></article>`;
  }).join('');
  const spent = txs().filter(x => x.kind === 'out' && isSave(x.from));
  return `<div class="pots">${pots}<button class="pot new" data-acc="save">${ICON.plus}<span>Nowy cel, np. nowy sprzęt albo wakacje</span></button></div>
    <section><h2>Na co poszły oszczędności</h2>${spent.length ? `<ul class="ops">${spent.slice(0, 30).map(x => row(x, true)).join('')}</ul>` : '<div class="empty"><p>Jeszcze nic stąd nie wydałeś.</p></div>'}</section>`;
}

function vSet() {
  const theme = document.documentElement.dataset.theme || '';
  return `<section class="set"><h2>Synchronizacja</h2>${window.MIKSER?.demo ? '<p>To tylko podgląd z przykładowymi danymi. Nic się tu nie zapisuje.</p>' : !db ? '<p>Ta przeglądarka nie pozwala zapisywać danych, więc synchronizacja jest tu wyłączona.</p>' : conn
    ? `<p>${sync.msg ? esc(sync.msg) : 'Włączona. Zmiany z innych urządzeń pojawiają się same.'}</p><div class="btns"><button data-act="sync">Synchronizuj teraz</button><button data-act="link">Podłącz kolejne urządzenie</button><button data-act="logout">Wyloguj to urządzenie</button></div>`
    : `<p>Dane są teraz tylko na tym urządzeniu. Połącz je ze skrytką, żeby mieć to samo na telefonie i komputerze.</p><button class="main" data-act="connect">Włącz synchronizację</button>`}</section>
  <section class="set"><h2>PIN i blokada</h2><p>${pinRec() ? 'Włączone. Po 10 minutach bez używania pulpit się blokuje i trzeba wpisać PIN.' : 'Po ustawieniu PIN-u pulpit zablokuje się sam po 10 minutach bez używania.'}</p><div class="btns">${pinRec() ? '<button data-act="setpin">Zmień PIN</button><button data-act="lock">Zablokuj teraz</button><button data-act="pinoff">Wyłącz PIN</button>' : '<button class="main" data-act="setpin">Ustaw PIN</button>'}</div></section>
  <section class="set"><h2>Firmy i oszczędności</h2><ul class="edit">${accs('', 1).map(a => `<li><i class="dot" style="--c:${a.color}"></i><span>${esc(a.name)}${a.arch ? ' (schowana)' : ''}${a.put ? `<small>Podpowiadam ${zl(a.put)} do odłożenia z każdej wpłaty</small>` : ''}</span><button class="link" data-acc="${a.id}">Zmień</button></li>`).join('')}</ul><div class="btns"><button data-acc="work">Dodaj firmę</button><button data-acc="save">Dodaj cel</button></div></section>
  <section class="set"><h2>Na co wydajesz</h2><ul class="edit">${cats().map(c => `<li><span>${esc(c.name)}</span><button class="link" data-cat="${c.id}">Zmień</button></li>`).join('')}</ul><div class="btns"><button data-cat="">Dodaj kategorię</button></div></section>
  <section class="set"><h2>Wygląd</h2><select data-theme-pick aria-label="Wygląd">${opt('', 'Taki jak w telefonie', theme)}${opt('light', 'Jasny', theme)}${opt('dark', 'Ciemny', theme)}</select></section>
  <section class="set"><h2>Kopia i eksport</h2><p>Kopia zawiera wszystko i nie jest zaszyfrowana, więc trzymaj ją w bezpiecznym miejscu.</p><div class="btns"><button data-act="backup">Pobierz kopię</button><button data-act="restore">Wczytaj kopię</button><button data-act="csv">Pobierz do Excela (CSV)</button></div><input type="file" id="file" accept=".json,application/json" hidden></section>`;
}

/* ───────── Okna ───────── */
const sheet = $('#sheet');
let F = null, onOk = null;
function openSheet(html) { sheet.innerHTML = html; if (!sheet.open) sheet.showModal(); }
function closeSheet() { if (sheet.open) sheet.close(); }
sheet.addEventListener('close', () => { if (sheet.open) return; F = null; onOk = null; sheet.innerHTML = ''; });
let downOut = false;
sheet.addEventListener('pointerdown', e => { downOut = e.target === sheet; });
sheet.addEventListener('click', e => { if (e.target === sheet && downOut) closeSheet(); });
const head = t => `<header><h2>${t}</h2><button type="button" class="ico" data-act="close" aria-label="Zamknij">${ICON.x}</button></header>`;
function ask(title, text, okLabel, fn) { openSheet(`<form method="dialog" data-f="ask">${head(title)}<p>${esc(text)}</p><div class="btns end"><button type="button" data-act="close">Anuluj</button><button class="main danger">${okLabel}</button></div></form>`); onOk = fn; }

const chips = (name, list, cur) => `<div class="chips">${list.map(a => `<label style="--c:${a.color || 'var(--ink)'}"><input type="radio" name="${name}" value="${a.id}" ${a.id === cur ? 'checked' : ''}><span>${esc(a.name)}</span></label>`).join('')}</div>`;

function openForm(kind, o = {}) {
  const w = accs('work'), s = accs('save'), any = accs();
  if (!any.length) return toast('Najpierw dodaj firmę w ustawieniach.');
  const lastAcc = txs().find(x => x.kind === kind && live(x.from || x.to) && !live(x.from || x.to).arch);
  const a = o.a || (lastAcc && (kind === 'in' ? lastAcc.to : lastAcc.from)) || (w[0] || s[0]).id;
  F = { kind, amt: o.amt || 0, a, to: o.to || (s[0] && s[0].id !== a ? s[0].id : any.find(x => x.id !== a)?.id), cat: o.cat || '', who: '', note: '', date: iso(), edit: null };
  if (kind === 'move' && F.a === F.to) F.a = (w[0] || any.find(x => x.id !== F.to))?.id;
  drawForm(); if (!o.amt) $('[name=amt]', sheet).focus();
}
function editForm(id) {
  let x = live(id); if (!x) return;
  if (x.link && live(x.link)) x = live(x.link);
  const part = all('tx').find(y => y.link === x.id);
  F = { kind: x.kind, amt: x.amt, a: x.kind === 'in' ? x.to : x.from, to: x.to, cat: x.cat || '', who: x.who || '', note: x.note || '', date: x.date, edit: x, part, cut: x.kind === 'in' ? part?.amt || 0 : undefined, pot: part?.to };
  drawForm();
}
function drawForm() {
  const keep = (...ids) => a => !a.arch || ids.includes(a.id);
  const any = accs('', 1).filter(keep(F.a, F.to)), saves = accs('save', 1).filter(keep(F.pot)), k = F.kind;
  const tab = (v, t) => `<label><input type="radio" name="kind" value="${v}" ${k === v ? 'checked' : ''}><span>${t}</span></label>`;
  const people = [...new Set(txs().map(x => x.who).filter(Boolean))].slice(0, 60);
  openSheet(`<form method="dialog" data-f="tx" novalidate>${head(F.edit ? 'Popraw operację' : 'Nowa operacja')}
    <div class="seg" role="radiogroup" aria-label="Rodzaj">${tab('in', 'Wpłata')}${tab('out', 'Wypłata')}${tab('move', 'Przenieś')}</div>
    <label class="amt"><span>Kwota</span><input name="amt" inputmode="decimal" autocomplete="off" placeholder="0" value="${forInput(F.amt)}"><b>zł</b></label>
    ${k === 'move' ? `<div class="fader"><input type="range" name="fade" min="0" max="1000" value="0" aria-label="Ile przenieść"><div class="pcts">${[100, 200, 500, 0].map(p => `<button type="button" data-p="${p}">${p ? p + ' zł' : 'Wszystko'}</button>`).join('')}</div></div>` : ''}
    <fieldset><legend>${{ in: 'Skąd pieniądze', out: 'Z czego płacisz', move: 'Skąd' }[k]}</legend>${chips('a', any, F.a)}</fieldset>
    ${k === 'move' ? `<fieldset><legend>Dokąd</legend>${chips('to', any, F.to)}</fieldset>` : ''}
    ${k === 'in' && saves.length ? `<div class="auto"><label>Od razu odłóż <input name="cut" inputmode="decimal" autocomplete="off" placeholder="0"> zł</label><select name="pot" aria-label="Gdzie odłożyć">${saves.map(s => opt(s.id, 'na: ' + s.name, F.pot || saves[0].id)).join('')}</select><small></small></div>` : ''}
    ${k === 'out' ? `<fieldset><legend>Na co</legend>${chips('cat', cats(), F.cat)}</fieldset><label class="fld"><span>Komu (nieobowiązkowe)</span><input name="who" maxlength="80" list="ppl" autocomplete="off" value="${esc(F.who)}" placeholder="np. imię pracownika"><datalist id="ppl">${people.map(p => `<option value="${esc(p)}">`).join('')}</datalist></label>` : ''}
    <div class="two"><label class="fld"><span>Data</span><input type="date" name="date" value="${F.date}" required></label><label class="fld"><span>Notatka</span><input name="note" maxlength="300" autocomplete="off" value="${esc(F.note)}"></label></div>
    <p class="warn" role="alert"></p>
    <div class="btns end">${F.edit ? '<button type="button" class="del" data-act="deltx">Usuń</button>' : ''}<button class="main">${F.edit ? 'Zapisz zmiany' : { in: 'Wpłać', out: 'Wypłać', move: 'Przenieś' }[k]}</button></div></form>`);
  setCut(); liveForm();
}
const fld = n => $(`[name=${n}]`, sheet), val = n => (sheet.querySelector(`[name=${n}]:checked`) || fld(n))?.value ?? '';
function readForm() {
  F.amt = parseMoney(val('amt')); F.a = sheet.querySelector('[name=a]:checked')?.value; F.date = val('date'); F.note = val('note').trim();
  if (fld('to')) F.to = sheet.querySelector('[name=to]:checked')?.value;
  if (fld('cat')) { F.cat = sheet.querySelector('[name=cat]:checked')?.value || ''; F.who = val('who').trim(); }
  if (fld('cut')) { F.cut = parseMoney(val('cut')); F.pot = val('pot'); }
}
function setCut() { if (fld('cut')) fld('cut').value = forInput(F.cut ?? live(F.a)?.put); }
/** ile jest na koncie bez edytowanej właśnie operacji */
function avail(id) {
  let v = balances().get(id) || 0;
  for (const x of [F.edit, F.part]) if (x) { if (x.from === id) v += x.amt; if (x.to === id) v -= x.amt; }
  return v;
}
function liveForm(from) {
  readForm();
  const w = $('.warn', sheet), v = avail(F.a); w.textContent = ''; w.classList.remove('bad');
  if (F.kind !== 'in' && F.amt > v) w.textContent = `W „${accName(F.a)}” jest ${zl(v)}, więc zejdzie na minus.`;
  const lk = F.kind !== 'in' && live(F.a)?.lock && !F.edit;
  if (F.sure && F.sure !== F.a) { F.sure = null; const m = $('button.main', sheet); m.textContent = { in: 'Wpłać', out: 'Wypłać', move: 'Przenieś' }[F.kind]; }
  if (lk) w.textContent = `„${accName(F.a)}” to nietykalne pieniądze. ` + w.textContent;
  const r = fld('fade');
  if (r) { r.disabled = v <= 0; if (from !== 'fade') r.value = v > 0 ? clamp(F.amt / v * 1000, 0, 1000) : 0; r.style.setProperty('--p', r.value / 10 + '%'); r.style.setProperty('--c', accColor(F.a)); r.style.setProperty('--d', accColor(F.to)); }
  const s = $('.auto small', sheet); if (s) s.textContent = !F.cut || !F.amt ? '' : F.cut > F.amt ? 'To więcej niż cała wpłata.' : `Na ${accName(F.a)} zostanie ${zl(F.amt - F.cut)}.`;
}
function bad(msg, name) { const w = $('.warn', sheet); w.textContent = msg; w.classList.add('bad'); if (name) fld(name)?.focus(); }

function submitTx() {
  readForm();
  if (!F.amt) return bad('Wpisz kwotę, np. 250 albo 99,50.', 'amt');
  if (!F.a) return bad('Wybierz firmę.');
  if (!/^\d{4}-\d\d-\d\d$/.test(F.date)) return bad('Wybierz datę.', 'date');
  if (F.kind === 'in' && fld('cut') && !F.cut && /[^0\s,.]/.test(val('cut'))) return bad('Wpisz, ile złotych odłożyć, np. 400.', 'cut');
  if (F.kind === 'in' && F.cut > F.amt) return bad('Nie możesz odłożyć więcej, niż wpłacasz.', 'cut');
  if (F.kind === 'in' && F.cut && F.pot === F.a) return bad('Wpłacasz już prosto do tego miejsca, więc nie ma czego odkładać. Wpisz 0.', 'cut');
  if (F.kind === 'move' && (!F.to || F.to === F.a)) return bad('Wybierz dwa różne miejsca.');
  if (F.kind === 'out' && !F.cat) return bad('Wybierz, na co poszły pieniądze.');
  if (F.kind !== 'in' && live(F.a)?.lock && !F.edit && F.sure !== F.a) { F.sure = F.a; $('button.main', sheet).textContent = 'Tak, ruszam nietykalne'; return bad(`Na pewno? „${accName(F.a)}” to pieniądze, których miałeś nie ruszać.`); }
  const id = F.edit?.id || uid(), made = F.edit?.made || Date.now();
  const x = { id, type: 'tx', kind: F.kind, amt: F.amt, date: F.date, made };
  if (F.note) x.note = F.note;
  if (F.kind === 'in') x.to = F.a; else x.from = F.a;
  if (F.kind === 'move') x.to = F.to;
  if (F.kind === 'out') { x.cat = F.cat; if (F.who) x.who = F.who; }
  const recs = [x], cut = F.kind === 'in' && F.pot ? F.cut || 0 : 0;
  if (cut) recs.push({ id: F.part?.id || uid(), type: 'tx', kind: 'move', amt: cut, from: F.a, to: F.pot, date: F.date, made: made + 1, link: id });
  else if (F.part) recs.push({ id: F.part.id, type: 'tx', del: 1 });
  const msg = F.edit ? 'Zapisano zmiany.' : F.kind === 'in' ? `Wpłacono ${zl(F.amt)}${cut ? `, z tego ${zl(cut)} odłożone` : ''}.` : F.kind === 'out' ? `Wypłacono ${zl(F.amt)}.` : `Przeniesiono ${zl(F.amt)}.`;
  const back = [F.edit, F.part].filter(Boolean), fresh = recs.filter(r => !back.some(o => o.id === r.id));
  closeSheet(); save(...recs);
  toast(msg, () => save(...back, ...fresh.map(r => ({ id: r.id, type: 'tx', del: 1 }))));
}
function deleteTx() {
  const old = [F.edit, F.part].filter(Boolean);
  closeSheet(); remove(...old); toast('Usunięto operację.', () => save(...old));
}

function chanSheet(id) {
  const a = live(id); if (!a) return;
  const list = txs().filter(x => x.from === id || x.to === id);
  openSheet(`<div class="chsheet" style="--c:${a.color}">${head(esc(a.name))}<strong>${zl(balances().get(id))}</strong>
    <div class="quick"><button data-form="in" data-a="${id}">Wpłać</button><button data-form="out" data-a="${id}">Wypłać</button><button data-form="move" data-a="${id}">Przenieś</button></div>
    ${list.length ? `<ul class="ops">${list.slice(0, 15).map(x => row(x, true)).join('')}</ul>` : '<div class="empty"><p>Nie ma tu jeszcze żadnej operacji.</p></div>'}
    <div class="btns end"><button data-acc="${id}">Zmień nazwę i kolor</button>${list.length > 15 ? `<button data-tohist="acc" data-v="${id}">Cała historia</button>` : ''}</div></div>`);
}
function accForm(arg) {
  const a = live(arg), kind = a?.kind || arg, used = a && (a.start > 0 || all('tx').some(x => x.from === a.id || x.to === a.id));
  const color = a?.color || COLORS.find(c => !accs('', 1).some(x => x.color === c)) || COLORS[4];
  openSheet(`<form method="dialog" data-f="acc" novalidate>${head(a ? 'Zmień: ' + esc(a.name) : kind === 'save' ? 'Nowy cel' : 'Nowa firma lub praca')}
    <label class="fld"><span>Nazwa</span><input name="name" maxlength="40" autocomplete="off" value="${esc(a?.name || '')}"></label>
    ${kind === 'save' ? `<label class="fld"><span>Ile chcesz uzbierać (nieobowiązkowe)</span><input name="goal" inputmode="decimal" autocomplete="off" value="${forInput(a?.goal)}" placeholder="np. 10 000"></label><label class="fld"><span>Ile było tam na początku (nie liczy się jako zarobek)</span><input name="start" inputmode="decimal" autocomplete="off" value="${forInput(a?.start)}" placeholder="0"></label><label class="chk"><input type="checkbox" name="lock" ${a?.lock ? 'checked' : ''}><span>Nietykalne: ostrzegaj, zanim coś stąd wypłacę</span></label>`
      : `<label class="fld"><span>Ile złotych podpowiadać do odłożenia (nieobowiązkowe)</span><input name="put" inputmode="decimal" autocomplete="off" value="${forInput(a?.put)}" placeholder="np. 400"></label>`}
    <fieldset><legend>Kolor</legend><div class="cols">${COLORS.map(c => `<label><input type="radio" name="color" value="${c}" ${c === color ? 'checked' : ''} aria-label="Kolor ${c}"><i style="background:${c}"></i></label>`).join('')}</div></fieldset>
    <p class="warn" role="alert"></p><div class="btns end">${a ? `<button type="button" class="del" data-act="dropacc">${a.arch ? 'Przywróć' : used ? 'Schowaj' : 'Usuń'}</button>` : ''}<button class="main">Zapisz</button></div></form>`);
  $('.warn', sheet).textContent = used && !a.arch ? 'Po schowaniu znika z pulpitu i nie wlicza się do „Masz razem”. Historia zostaje, a przywrócisz to w ustawieniach.' : '';
  onOk = () => {
    const name = val('name').trim(); if (!name) return bad('Wpisz nazwę.', 'name');
    const r = { ...(a || { id: uid(), type: 'acc', kind, ord: Math.max(0, ...accs(kind, 1).map(x => x.ord || 0)) + 1 }), name, color: val('color') };
    if (kind === 'save') { r.goal = parseMoney(val('goal')); if (val('goal').trim() && !r.goal) return bad('Wpisz kwotę, np. 10 000.', 'goal'); r.start = parseMoney(val('start')); if (!r.start && /[1-9]/.test(val('start'))) return bad('Wpisz kwotę, np. 5 475.', 'start'); r.lock = fld('lock').checked ? 1 : 0; } else r.put = parseMoney(val('put'));
    closeSheet(); save(r); toast(`Zapisano: ${name}.`);
  };
  sheet.dataset.acc = a?.id || '';
}
function dropAcc() {
  const a = live(sheet.dataset.acc); if (!a) return;
  const used = a.start > 0 || all('tx').some(x => x.from === a.id || x.to === a.id);
  closeSheet();
  if (a.arch) return save({ ...a, arch: 0 });
  used ? save({ ...a, arch: 1 }) : remove(a);
  toast(`${used ? 'Schowano' : 'Usunięto'}: ${a.name}.`, () => save(a));
}
function catForm(id) {
  const c = live(id);
  openSheet(`<form method="dialog" data-f="cat" novalidate>${head(c ? 'Zmień kategorię' : 'Nowa kategoria')}<label class="fld"><span>Nazwa</span><input name="name" maxlength="40" autocomplete="off" value="${esc(c?.name || '')}"></label>
    <p class="warn" role="alert"></p><div class="btns end">${c ? '<button type="button" class="del" data-act="dropcat">Usuń</button>' : ''}<button class="main">Zapisz</button></div></form>`);
  sheet.dataset.cat = id || '';
  onOk = () => { const name = val('name').trim(); if (!name) return bad('Wpisz nazwę.', 'name'); closeSheet(); save({ ...(c || { id: uid(), type: 'cat', ord: Math.max(0, ...cats().map(x => x.ord || 0)) + 1 }), name }); };
}

function connectForm(url = '') {
  url = url || window.MIKSER?.url || '';
  openSheet(`<form method="dialog" data-f="conn" novalidate>${head('Włącz synchronizację')}<p>Wklej adres swojej skrytki. Jak ją założyć w kilka minut, opisuje plik README na GitHubie.</p>
    <label class="fld"><span>Adres skrytki</span><input name="url" type="url" autocomplete="off" value="${esc(url)}" placeholder="https://script.google.com/macros/s/…/exec"></label><p class="warn" role="alert"></p><div class="btns end"><button class="main">Dalej</button></div></form>`);
  onOk = () => busy(async () => {
    const u = val('url').trim(); if (!okUrl(u)) return bad('Adres powinien zaczynać się od https://script.google.com i kończyć na /exec.', 'url');
    const m = await call(u, { a: 'meta' }); passForm(u, m);
  });
  if (okUrl(url)) onOk();
}
function passForm(url, m) {
  const fresh = !m.ready;
  openSheet(`<form method="dialog" data-f="pass" novalidate>${head(fresh ? 'Ustaw hasło' : 'Wpisz hasło')}
    <p>${fresh ? 'Tym hasłem otworzysz aplikację na innych urządzeniach. Zapisz je w bezpiecznym miejscu, bo nie da się go odzyskać ani zresetować.' : 'To samo, które ustawiłeś na pierwszym urządzeniu.'}</p>
    <input type="text" name="username" autocomplete="username" value="centrum" hidden>
    <label class="fld"><span>Hasło</span><input name="p1" type="password" autocomplete="${fresh ? 'new-password' : 'current-password'}"></label>
    ${fresh ? '<label class="fld"><span>Powtórz hasło</span><input name="p2" type="password" autocomplete="new-password"></label>' : ''}
    <p class="warn" role="alert"></p><div class="btns end"><button class="main">${fresh ? 'Ustaw hasło i połącz' : 'Połącz'}</button></div></form>`);
  fld('p1').focus();
  onOk = () => busy(async () => {
    const p = val('p1');
    if (fresh && p.length < 10) return bad('Hasło musi mieć co najmniej 10 znaków. Dobre są trzy, cztery przypadkowe słowa.', 'p1');
    if (fresh && p !== val('p2')) return bad('Hasła się różnią. Wpisz je jeszcze raz.', 'p2');
    if (!p) return bad('Wpisz hasło.', 'p1');
    await connect(url, p, fresh, m.salt || b64(crypto.getRandomValues(new Uint8Array(16))));
    closeSheet(); render(); toast('Połączono. Od teraz wszystko synchronizuje się samo.');
  });
}
async function busy(fn) {
  const b = $('button.main', sheet), t = b.textContent; b.disabled = true; b.textContent = 'Chwila…';
  try { await fn(); } catch (e) { console.warn(e); bad(errText(e)); } finally { if (b.isConnected) { b.disabled = false; b.textContent = t; } }
}

let toastT;
function toast(msg, undo) {
  if (locked) return;
  const t = $('#toast'); t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button>Cofnij</button>' : ''}`; t.className = 'on';
  if (undo) $('button', t).onclick = () => { t.className = ''; undo(); };
  clearTimeout(toastT); toastT = setTimeout(() => { t.className = ''; }, undo ? 7000 : 3500);
}

/* ───────── Kopia, eksport ───────── */
function download(name, type, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
function csv() {
  const q = s => { s = String(s ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; };
  const n = { in: 'Wpłata', out: 'Wypłata', move: 'Przeniesienie' };
  const rows = txs().map(x => [x.date, n[x.kind], (x.amt / 100).toFixed(2).replace('.', ','), q(x.from && accName(x.from)), q(x.to && accName(x.to)), q(x.cat && catName(x.cat)), q(x.who), q(x.note)].join(';'));
  download(`centrum-${iso()}.csv`, 'text/csv', '\ufeff' + ['Data;Rodzaj;Kwota;Z;Do;Na co;Komu;Notatka', ...rows].join('\r\n'));
}
async function restore(file) {
  try {
    const j = JSON.parse(await file.text()); if (j.app !== 'mikser' || !Array.isArray(j.recs)) throw 0;
    const n = await merge(j.recs.map(clean).filter(x => x && x.type !== 'pin'), { queue: true }); render(); syncSoon();
    toast(n ? `Wczytano wpisy z kopii: ${n}.` : 'Wszystko z tej kopii już tu jest.');
  } catch { toast('To nie jest plik kopii z tej aplikacji.'); }
}

/* ───────── Obsługa kliknięć ───────── */
const ACT = {
  setpin: pinForm, pinoff: pinOff, lock: lockNow, forgot: forgotPin,
  close: closeSheet, deltx: deleteTx, dropacc: dropAcc, csv, connect: () => connectForm(),
  dropcat: () => { const c = live(sheet.dataset.cat); closeSheet(); remove(c); toast(`Usunięto: ${c.name}.`, () => save(c)); },
  hide: () => { hidden = !hidden; kvSet('hidden', hidden); render(); },
  more: () => { hist.n += 200; paintHist(); },
  sync: () => { if (!conn) return db ? connectForm() : toast('Ta przeglądarka nie pozwala zapisywać danych.'); if (sync.msg) toast(sync.msg); fails = 0; syncSoon(); },
  link: async () => { const u = `${location.href.split(/[?#]/)[0]}#polacz=${encodeURIComponent(conn.url)}`; try { await navigator.clipboard.writeText(u); toast('Skopiowano link. Otwórz go na drugim urządzeniu i wpisz hasło.'); } catch { ask('Link dla drugiego urządzenia', u, 'Gotowe', () => {}); } },
  backup: () => download(`centrum-kopia-${iso()}.json`, 'application/json', JSON.stringify({ app: 'mikser', v: 1, recs: [...R.values()].filter(x => x.type !== 'pin') })),
  restore: () => $('#file').click(),
  logout: async () => {
    const n = await waiting();
    ask('Wylogować to urządzenie?', n ? `Uwaga: liczba zmian, które nie zostały jeszcze wysłane i przepadną: ${n}. Połącz się z internetem, żeby je najpierw zsynchronizować.` : 'Dane znikną z tego urządzenia, ale zostaną w skrytce i na innych urządzeniach.', 'Wyloguj', async () => {
      conn = null; const tx = db.transaction(['recs', 'out', 'kv'], 'readwrite'); ['recs', 'out', 'kv'].forEach(s => tx.objectStore(s).clear()); await done(tx); tabs?.postMessage('conn'); location.reload();
    });
  },
};
document.addEventListener('click', e => {
  const b = e.target.closest('button,[data-chan]'); if (!b) return;
  const d = b.dataset;
  if (d.key) key(d.key);
  else if (d.go) go(d.go);
  else if (d.act) ACT[d.act]();
  else if (d.form) openForm(d.form, { a: d.a, to: d.to });
  else if (d.edit) editForm(d.edit);
  else if (d.acc !== undefined) accForm(d.acc);
  else if (d.cat !== undefined) catForm(d.cat);
  else if (d.chan) chanSheet(d.chan);
  else if (d.month) { month = addMonths(month, Number(d.month)); render(); }
  else if (d.setmonth) { month = d.setmonth; render(); }
  else if (d.tohist) { closeSheet(); hist = { q: '', acc: '', kind: '', cat: '', n: 80, [d.tohist]: d.v }; go('hist'); }
  else if (d.p) { readForm(); fld('amt').value = forInput(Number(d.p) * 100 || Math.max(0, avail(F.a))); liveForm(); }
});
document.addEventListener('submit', e => { e.preventDefault(); if (e.target.dataset.f === 'tx') submitTx(); else if (e.target.dataset.f === 'ask') { const f = onOk; closeSheet(); f(); } else onOk?.(); });
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.hist) { hist[t.dataset.hist] = t.value; hist.n = 80; paintHist(); }
  else if (t.name === 'fade') { const v = avail(F.a), step = v > 100000 ? 1000 : 100, raw = v * t.value / 1000; fld('amt').value = forInput(t.value >= 1000 ? v : Math.min(v, Math.round(raw / step) * step)); liveForm('fade'); }
  else if (F && t.name !== 'kind') liveForm();
});
document.addEventListener('change', e => {
  const t = e.target;
  if (t.name === 'kind') { readForm(); F.kind = t.value; if (F.kind === 'move' && (!F.to || F.to === F.a)) F.to = accs().find(a => a.id !== F.a)?.id; F.cut = undefined; drawForm(); }
  else if (t.name === 'a' && F && !F.edit && fld('cut')) { F.cut = undefined; setCut(); liveForm(); }
  else if (t.dataset.stat !== undefined) { stat = t.value; render(); }
  else if (t.dataset.themePick !== undefined) { setTheme(t.value); kvSet('theme', t.value); }
  else if (t.id === 'file' && t.files[0]) { restore(t.files[0]); t.value = ''; }
});
function setTheme(v) { if (v) document.documentElement.dataset.theme = v; else delete document.documentElement.dataset.theme; paintTheme(); }
const darkMq = matchMedia('(prefers-color-scheme: dark)');
function paintTheme() { const v = document.documentElement.dataset.theme; $('meta[name=theme-color]').content = (v ? v === 'dark' : darkMq.matches) ? '#101714' : '#F4F6F5'; }
darkMq.addEventListener('change', paintTheme);

/* ───────── Start ───────── */
(async () => {
  SEED.forEach(r => R.set(r.id, r));
  const demo = window.MIKSER?.demo;
  if (demo) demo(R); else try {
    db = await openDb();
    dev = await kvGet('dev') || dev; await kvSet('dev', dev);
    if (!await kvGet('seeded')) { await merge(SEED); await kvSet('seeded', 1); }
    await load();
    hidden = !!await kvGet('hidden'); setTheme(await kvGet('theme') || '');
    conn = await kvGet('conn') || null;
    navigator.storage?.persist?.();
  } catch (e) { console.warn(e); db = null; toast('Ta przeglądarka nie zapisuje danych. Otwórz ją w zwykłym oknie, nie prywatnym.'); }
  if (db && await kvGet('ver') !== 2) { await kvSet('rev', 0); await kvSet('ver', 2); }
  if (conn) sync.st = 'busy';
  checkLock(); if (!locked) seen(true);
  render();
  const link = location.hash.match(/^#polacz=(.+)/), act = new URLSearchParams(location.search).get('do');
  if (link || act) history.replaceState(null, '', location.pathname);
  if (link && !conn && db) connectForm(decodeURIComponent(link[1]));
  else if (['in', 'out', 'move'].includes(act)) { if (locked) afterUnlock = () => openForm(act); else openForm(act); }
  else if (!conn && db && window.MIKSER?.url && !all('tx').length) connectForm();
  if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) navigator.serviceWorker.register('sw.js').catch(e => console.warn(e));
})();
