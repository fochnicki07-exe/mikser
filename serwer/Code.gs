/**
 * MIKSER: skrytka synchronizacji (Google Apps Script)
 *
 * Trzyma wyłącznie zaszyfrowane wpisy. Klucz powstaje z Twojego hasła
 * na telefonie lub komputerze i nigdy tu nie trafia.
 *
 * Każda zmiana to nowy wiersz arkusza, a numer wiersza to numer wersji.
 * Nie edytuj ani nie kasuj wierszy ręcznie.
 */
var LIMIT = 400;

function doGet() {
  return out_({ ok: true, app: 'mikser' });
}

function doPost(e) {
  try {
    var q = JSON.parse(e.postData.contents);
    if (q.a === 'meta') {
      var salt = props_().getProperty('salt');
      return out_({ ok: true, app: 'mikser', ready: !!salt, salt: salt || null });
    }
    if (q.a === 'init') return out_(init_(q));
    if (q.a === 'sync') return out_(sync_(q));
    return out_({ ok: false, err: 'action' });
  } catch (err) {
    return out_({ ok: false, err: 'server', msg: String(err) });
  }
}

function init_(q) {
  if (!/^[A-Za-z0-9+\/=]{20,60}$/.test(q.salt || '') || String(q.auth || '').length < 40) {
    return { ok: false, err: 'bad' };
  }
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var p = props_();
    if (p.getProperty('salt')) return { ok: false, err: 'taken' };
    var ss = SpreadsheetApp.create('Mikser: zaszyfrowane dane (nie edytować)');
    var sh = ss.getSheets()[0];
    sh.setName('log');
    sh.getRange('A:A').setNumberFormat('@');
    SpreadsheetApp.flush();
    p.setProperty('sheet', ss.getId());
    p.setProperty('auth', hash_(q.auth));
    p.setProperty('salt', q.salt);
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

function sync_(q) {
  var p = props_();
  if (!p.getProperty('salt')) return { ok: false, err: 'empty' };
  if (hash_(String(q.auth || '')) !== p.getProperty('auth')) {
    Utilities.sleep(1000);
    return { ok: false, err: 'auth' };
  }
  var sh = SpreadsheetApp.openById(p.getProperty('sheet')).getSheetByName('log');
  var push = Array.isArray(q.push) ? q.push.slice(0, LIMIT) : [];

  if (push.length) {
    var rows = push.map(function (r) {
      var s = JSON.stringify({ iv: String(r.iv), ct: String(r.ct) });
      if (s.length > 45000) throw new Error('Wpis jest za duży');
      return [s];
    });
    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      var at = sh.getLastRow();
      var miss = at + rows.length - sh.getMaxRows();
      if (miss > 0) sh.insertRowsAfter(sh.getMaxRows(), miss + 500);
      sh.getRange(at + 1, 1, rows.length, 1).setValues(rows);
      SpreadsheetApp.flush();
    } finally {
      lock.releaseLock();
    }
  }

  var since = Math.max(0, Math.floor(Number(q.since) || 0));
  var last = sh.getLastRow();
  if (since > last) return { ok: true, reset: true };
  var n = Math.min(LIMIT, last - since);
  var items = n ? sh.getRange(since + 1, 1, n, 1).getValues().map(function (r) {
    try { return JSON.parse(r[0]); } catch (err) { return null; }
  }) : [];
  return { ok: true, rev: since + n, more: since + n < last, items: items };
}

function props_() { return PropertiesService.getScriptProperties(); }

function hash_(s) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s));
}

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
