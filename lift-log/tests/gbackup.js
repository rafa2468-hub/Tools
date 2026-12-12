// Google backup (1.0.9): runs the real backup/Code.gs against a fake Google Drive, and the app against that script.
// Usage: node gbackup.js <app folder> <chrome.exe> [screenshot folder]
const http = require('http'), fs = require('fs'), path = require('path'), vm = require('vm');
const { chromium } = require('playwright-core');
const APP = path.resolve(process.argv[2]), CHROME = process.argv[3], SHOTS = process.argv[4];
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('PASS', n); } else { fail++; console.log('FAIL', n, JSON.stringify(x === undefined ? '' : x)); } };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]).replace(/^\/app\//, '/'); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(APP, p);
  if (!f.startsWith(APP) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});
const EP = 'https://script.google.com/macros/s/AKfycbFAKE-test_1/exec';
// ---- a fake Google for the real script
function fakeGoogle() {
  const g = { files: [], folders: [], props: {}, mail: [], clock: 0 };
  const out = (content) => { const o = { content, mime: null, setMimeType(m) { o.mime = m; return o; }, getContent: () => content }; return o; };
  const mkFile = (name, text) => { const f = { name, text, trashed: false, created: new Date(), getName: () => f.name, getDateCreated: () => f.created, getBlob: () => ({ getDataAsString: () => f.text }), setTrashed(v) { f.trashed = v; } }; g.files.push(f); return f; };
  const mkFolder = (name) => { const d = { id: 'folder' + g.folders.length, name, trashed: false, getId: () => d.id, isTrashed: () => d.trashed, createFile: (n, t) => mkFile(n, t), getFiles() { const live = g.files.filter(f => !f.trashed); let i = 0; return { hasNext: () => i < live.length, next: () => live[i++] }; } }; g.folders.push(d); return d; };
  const ctx = {
    ContentService: { createTextOutput: out, MimeType: { JSON: 'json', TEXT: 'text' } },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in g.props ? g.props[k] : null), setProperty: (k, v) => { g.props[k] = v; } }) },
    DriveApp: { createFolder: mkFolder, getFolderById: id => { const d = g.folders.find(x => x.id === id); if (!d) throw new Error('gone'); return d; } },
    LockService: { getScriptLock: () => ({ waitLock() { }, releaseLock() { } }) },
    Utilities: { getUuid: () => require('crypto').randomUUID(), formatDate: () => { g.clock++; const s = String(g.clock).padStart(3, '0'); return '2026-11-08_10-00-00-' + s; } },
    ScriptApp: { getService: () => ({ getUrl: () => EP }) },
    MailApp: { sendEmail: (to, subject, body) => g.mail.push({ to, subject, body }) },
    Session: { getEffectiveUser: () => ({ getEmail: () => 'her@example.com' }) },
    JSON, Date, String, Math
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(APP, 'backup', 'Code.gs'), 'utf8'), ctx);
  g.ctx = ctx;
  g.get = p => ctx.doGet({ parameter: p }).getContent();
  g.post = o => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(o) } }).getContent());
  g.live = () => g.files.filter(f => !f.trashed);
  return g;
}
const now = Date.now(), SQ = 'd-barbell-back-squat';
const sess = (id, days) => ({ id, dayId: 'd1', splitId: 'sp', name: 'Legs', start: now - days * 864e5, end: now - days * 864e5 + 3e6, unit: 'lb', notes: '', entries: [{ exId: SQ, name: 'Barbell Back Squat', sets: [{ w: 135, r: 8 }] }] });
const seed = (n, extra = {}) => ({ v: 1, unit: 'lb', activeSplitId: 'sp', lastBackup: now, hideInstall: true, repsV: 1, calc: {}, exercises: [{ id: 'c-m', name: 'Łydki na maszynie', group: 'Legs', custom: true }], splits: [{ id: 'sp', name: 'PPL', days: [{ id: 'd1', name: 'Legs', items: [{ exId: SQ, sets: 1, reps: '6-10' }] }] }], sessions: Array.from({ length: n }, (_, i) => sess('s' + i, 30 - i)), active: null, ...extra });

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const URL = `http://127.0.0.1:${server.address().port}/app/`;
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });

  // ---- the script alone
  let G = fakeGoogle();
  let t = G.get({});
  ok(/Check your Gmail/.test(t) && G.mail.length === 1, 'opening the plain address emails the link', t);
  const key = G.props.key, LINK = EP + '?key=' + key;
  ok(G.mail[0].to === 'her@example.com' && G.mail[0].subject === 'Lift Log backup link' && G.mail[0].body.includes(LINK), 'the email goes to the owner and holds the link', G.mail[0]);
  ok(/^[0-9a-f]{64}$/.test(key), 'the secret is 64 hex characters, as on real Google', key);
  t = G.get({});
  ok(/already emailed/.test(t) && G.mail.length === 1, 'a second visit the same day sends nothing');
  ok(G.folders.length === 1 && G.folders[0].name === 'Lift Log Backups', 'creates the Drive folder');
  ok(JSON.parse(G.get({ key: 'wrong', action: 'latest' })).code === 'key', 'wrong key: refused on read');
  ok(G.post({ key: 'wrong', action: 'save', workouts: 1, text: '{"app":"liftlog"}' }).code === 'key' && G.live().length === 0, 'wrong key: refused on save, nothing written');
  ok(G.post({ key, action: 'save', workouts: 1, text: '{"hello":1}' }).code === 'bad' && G.post({ key, action: 'save', workouts: 1, text: 'junk' }).code === 'bad', 'anything that is not a Lift Log backup is refused');
  ok(JSON.parse(G.get({ key, action: 'info' })).empty === true, 'empty until the first save');
  t = G.get({ key });
  ok(/paste it into Lift Log/.test(t) && !t.includes('sessions'), 'tapping the link itself shows a note, not her data', t);
  let allSaved = true;
  for (let i = 1; i <= 33; i++) allSaved = G.post({ key, action: 'save', workouts: i, text: JSON.stringify({ app: 'liftlog', n: i }) }).ok === true && allSaved;
  ok(allSaved, '33 saves accepted');
  ok(G.live().length === 30, 'keeps the newest 30', G.live().length);
  ok(G.files.filter(f => f.trashed).length === 3 && G.files.filter(f => f.trashed).every(f => /-[123]w\.json$/.test(f.name)), 'the 3 oldest went to the Drive trash', G.files.filter(f => f.trashed).map(f => f.name));
  let inf = JSON.parse(G.get({ key, action: 'latest' }));
  ok(inf.workouts === 33 && JSON.parse(inf.text).n === 33 && inf.at > 0, 'latest is the newest save', inf);
  let r = G.post({ key, action: 'save', workouts: 2, text: '{"app":"liftlog"}' });
  ok(r.code === 'smaller' && r.have === 33 && r.sent === 2 && G.live().length === 30, 'fewer workouts refused, nothing written', r);
  ok(G.post({ key, action: 'save', workouts: 2, force: true, text: '{"app":"liftlog","f":1}' }).ok === true && JSON.parse(G.get({ key, action: 'info' })).workouts === 2, 'a forced save goes through');
  ok(G.live().length === 30, 'still 30 after the forced save');

  // ---- the app against the script
  const open = async (G, s, opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, colorScheme: opts.dark ? 'dark' : 'light' });
    const page = await ctx.newPage(); page.errors = []; page.net = []; page.dialogs = []; page.answer = true; page.down = false;
    page.on('pageerror', x => page.errors.push(String(x)));
    page.on('dialog', d => { page.dialogs.push(d.message()); page.answer ? d.accept() : d.dismiss(); });
    await page.route('https://script.google.com/**', async route => {
      const q = route.request(); page.net.push(q.method());
      if (page.down) return route.abort('failed');
      const headers = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' };
      if (q.method() === 'POST') { const o = G.ctx.doPost({ postData: { contents: q.postData() } }); return route.fulfill({ status: 200, headers, body: o.getContent() }); }
      const u = new global.URL(q.url()), p = {}; u.searchParams.forEach((v, k) => { p[k] = v; });
      return route.fulfill({ status: 200, headers, body: G.ctx.doGet({ parameter: p }).getContent() });
    });
    await page.goto(URL);
    await page.evaluate(x => localStorage.setItem('liftlog.v1', JSON.stringify(x)), s);
    page.net.length = 0;
    await page.reload(); await page.waitForTimeout(350);
    return page;
  };
  const S = p => p.evaluate(() => JSON.parse(JSON.stringify(S)));
  const settings = async p => { await p.locator('nav.tabs [data-tab="today"]').click(); await p.waitForTimeout(80); await p.locator('[data-a="open-settings"]').click(); await p.waitForTimeout(120); };
  const connect = async (p, link) => { await settings(p); await p.fill('#gbLink', link); await p.locator('[data-a="gb-connect"]').click(); await p.waitForTimeout(350); };
  const reopen = async p => { p.net.length = 0; await p.reload(); await p.waitForTimeout(350); };
  const toastText = p => p.locator('#toast').innerText();
  const finishOne = async p => {
    await p.locator('nav.tabs [data-tab="today"]').click(); await p.waitForTimeout(80);
    await p.locator('[data-a="start-day"]').first().click(); await p.waitForTimeout(150);
    await p.locator('input[data-in="w"]').first().fill('140'); await p.locator('input[data-in="r"]').first().fill('8');
    await p.locator('[data-a="set-done"]').first().click(); await p.waitForTimeout(100);
    p.net.length = 0; await p.locator('main [data-a="finish"]').click(); await p.waitForTimeout(350);
  };

  G = fakeGoogle(); G.get({}); const K = G.props.key, L = EP + '?key=' + K;
  const page = await open(G, seed(2));
  ok(page.net.length === 0, 'not connected: nothing is sent on open', page.net);
  await settings(page);
  ok(/Google backup/.test(await page.locator('main').innerText()) && await page.locator('#gbLink').isVisible(), 'Settings shows the Google backup card with a paste box');
  await page.locator('#gbLink').screenshot({ path: SHOTS ? (fs.mkdirSync(SHOTS, { recursive: true }), path.join(SHOTS, 'box.png')) : path.join(process.env.TEMP, 'gb-box.png') });
  await page.fill('#gbLink', 'https://example.com/x'); await page.locator('[data-a="gb-connect"]').click(); await page.waitForTimeout(150);
  ok(/doesn't look like/.test(await toastText(page)) && page.net.length === 0, 'a junk link is refused, nothing sent');
  await page.evaluate(() => { document.querySelector('#toast').textContent = ''; });
  await page.fill('#gbLink', L.slice(0, -10)); await page.locator('[data-a="gb-connect"]').click(); await page.waitForTimeout(150);
  ok(/doesn't look like/.test(await toastText(page)) && page.net.length === 0 && (await S(page)).gb.link === '', 'a cut-short link is refused before anything is sent');
  await page.fill('#gbLink', EP + '?key=' + '0'.repeat(64)); await page.locator('[data-a="gb-connect"]').click(); await page.waitForTimeout(250);
  ok(/refused/.test(await toastText(page)) && (await S(page)).gb.link === '', 'a wrong key is refused, not saved');
  await page.fill('#gbLink', '  here it is: ' + L + '  '); await page.locator('[data-a="gb-connect"]').click(); await page.waitForTimeout(350);
  let s = await S(page);
  ok(s.gb.link === L, 'connect pulls the link out of pasted text', s.gb);
  ok(G.live().length === 1 && /-2w\.json$/.test(G.live()[0].name), 'connecting saves straight away', G.live().map(f => f.name));
  const stored = JSON.parse(G.live()[0].text);
  ok(stored.app === 'liftlog' && stored.version === '1.0.9' && stored.data.sessions.length === 2, 'the Drive file is a normal Lift Log backup');
  ok(stored.data.exercises.some(e => e.name === 'Łydki na maszynie'), 'non-English names survive');
  let txt = await page.locator('main').innerText();
  ok(/Last saved:/.test(txt) && /2 workouts/.test(txt) && await page.locator('[data-a="gb-now"]').isVisible(), 'the card shows last saved and Back up now', txt.slice(0, 200));
  ok(/You can also save a copy yourself/.test(txt), 'the manual backup line no longer says "only on this phone"');
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'settings-connected.png'), fullPage: true });

  await finishOne(page);
  ok(page.net.join() === 'POST' && G.live().length === 2 && /-3w\.json$/.test(G.live()[1].name), 'finishing a workout saves to Google', page.net);
  await reopen(page);
  ok(page.net.length === 0 && G.live().length === 2, 'reopening with nothing changed sends nothing', page.net);
  await page.evaluate(() => { S.splits[0].name = 'New name'; save(); });
  await reopen(page);
  ok(page.net.join() === 'POST' && G.live().length === 3, 'a changed plan saves on the next open', page.net);
  await page.evaluate(() => { S.splits[0].name = 'Other'; startWorkout(S.splits[0], S.splits[0].days[0]); });
  await reopen(page);
  ok(page.net.length === 0 && G.live().length === 3, 'a workout in progress: no save on open', page.net);
  await page.evaluate(() => { S.active = null; save(); });
  await reopen(page);
  ok(G.live().length === 4, 'once the workout is gone, the change saves', G.live().length);

  // No signal
  page.down = true;
  await finishOne(page);
  s = await S(page);
  ok(page.net.join() === 'POST' && /Couldn't reach Google/.test(s.gb.err) && G.live().length === 4 && s.sessions.length === 4, 'no signal: the workout is safe on the phone, the error is kept', s.gb);
  page.down = false;
  await reopen(page);
  s = await S(page);
  ok(page.net.join() === 'POST' && s.gb.err === '' && G.live().length === 5 && /-4w\.json$/.test(G.live()[4].name), 'the next open sends it', s.gb);

  // Deleting a workout: refused, asks
  await page.evaluate(() => { S.sessions.pop(); save(); });
  await reopen(page);
  s = await S(page);
  ok(s.gb.conflict && s.gb.conflict.have === 4 && s.gb.conflict.sent === 3 && G.live().length === 5, 'fewer workouts: nothing overwritten, flagged', s.gb);
  txt = await page.locator('main').innerText();
  ok(/Check your Google backup/.test(txt) && /has 4 workouts, and this phone has 3/.test(txt), 'Today shows the warning', txt.slice(0, 300));
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, 'conflict.png'), fullPage: true });
  page.answer = false; await page.locator('[data-a="gb-force"]').click(); await page.waitForTimeout(250);
  ok(G.live().length === 5, 'declining the replace changes nothing');
  page.answer = true; page.dialogs.length = 0; await page.locator('[data-a="gb-force"]').click(); await page.waitForTimeout(300);
  s = await S(page);
  ok(G.live().length === 6 && /-3w\.json$/.test(G.live()[5].name) && !s.gb.conflict, 'confirming saves this phone as newest', s.gb);
  ok(/Older|older copies stay/.test(page.dialogs.join()), 'the confirm says older copies stay', page.dialogs);

  // Back up now, always a new copy
  await settings(page); await page.locator('[data-a="gb-now"]').click(); await page.waitForTimeout(300);
  ok(G.live().length === 7 && /Saved to Google/.test(await toastText(page)), 'Back up now saves');

  // Restore from Settings
  await page.evaluate(() => { S.sessions.length = 1; S.splits[0].name = 'Changed'; save(); render(); });
  page.answer = false; page.dialogs.length = 0; await page.locator('[data-a="gb-restore"]').click(); await page.waitForTimeout(250);
  ok((await S(page)).sessions.length === 1 && /Restore your Google backup/.test(page.dialogs[0]) && /3 workouts/.test(page.dialogs[0]), 'declining restore changes nothing', page.dialogs);
  page.answer = true; await page.locator('[data-a="gb-restore"]').click(); await page.waitForTimeout(350);
  s = await S(page);
  ok(s.sessions.length === 3 && s.gb.link === L && /restored/.test(await toastText(page)), 'restore brings the backup back and keeps the link', s.gb);
  ok(page.errors.length === 0, 'no page errors (main run)', page.errors);

  // ---- a new phone
  const fresh = { v: 1, unit: 'lb', activeSplitId: null, lastBackup: null, hideInstall: true, repsV: 1, calc: {}, exercises: [], splits: [], sessions: [], active: null };
  const before = G.live().length, wanted = JSON.parse(G.live().sort((a, b) => a.name < b.name ? 1 : -1)[0].text).data;
  const p2 = await open(G, fresh);
  p2.answer = false;
  await connect(p2, L);
  s = await S(p2);
  ok(/Restore your Google backup/.test(p2.dialogs[0]) && G.live().length === before, 'new phone: asks to restore; saying no overwrites nothing', p2.dialogs);
  ok(s.gb.conflict && s.gb.conflict.have === 3 && s.gb.conflict.sent === 0, 'new phone, declined: flagged, not wiped', s.gb);
  await p2.close();
  const p3 = await open(G, fresh);
  await connect(p3, L);
  s = await S(p3);
  ok(s.sessions.length === 3 && JSON.stringify(s.splits) === JSON.stringify(wanted.splits) && s.gb.link === L && s.gb.at > 0, 'new phone: everything comes back', s.sessions.length);
  ok(s.exercises.some(e => e.name === 'Łydki na maszynie'), 'new phone: her own exercises come back');
  ok(G.live().length === before && !p3.net.includes('POST'), 'new phone: restoring uploads nothing', p3.net);
  await reopen(p3);
  ok(p3.net.length === 0, 'new phone: nothing to send on the next open', p3.net);
  ok(p3.errors.length === 0, 'no page errors (new phone)', p3.errors);

  // ---- reminders, restore from a file, erase, disconnect
  const old = now - 30 * 864e5, G2 = fakeGoogle(); G2.get({}); const L2 = EP + '?key=' + G2.props.key;
  const p4 = await open(G2, seed(4, { lastBackup: null, gb: { link: L2, at: now - 864e5, count: 4, sum: 'x' } }));
  ok(!/Time for a backup/.test(await p4.locator('main').innerText()), 'a recent Google save means no backup reminder');
  await p4.evaluate(a => { S.gb.at = a; S.gb.sum = gbSum(); save(); render(); }, old);
  txt = await p4.locator('main').innerText();
  ok(/Time for a backup/.test(txt) && /stopped saving/.test(txt), 'Google quiet for 3 weeks: the reminder comes back', txt.slice(-200));
  const file = path.join(process.env.TEMP, 'gb-restore-test.json');
  fs.writeFileSync(file, JSON.stringify({ app: 'liftlog', exportedAt: new Date().toISOString(), data: seed(6) }));
  await p4.locator('#importFile').setInputFiles(file); await p4.waitForTimeout(300);
  s = await S(p4);
  ok(s.sessions.length === 6 && s.gb.link === L2, 'restoring a file keeps the Google link', s.gb);
  await p4.locator('nav.tabs [data-tab="today"]').click(); await p4.waitForTimeout(80);
  await settings(p4);
  await p4.locator('[data-a="gb-disconnect"]').click(); await p4.waitForTimeout(150);
  ok((await S(p4)).gb.link === '' && await p4.locator('#gbLink').isVisible(), 'Disconnect goes back to the paste box');
  await p4.evaluate(l => { S.gb.link = l; save(); render(); }, L2);
  await p4.locator('[data-a="erase"]').click(); await p4.waitForTimeout(250);
  ok((await S(p4)).gb.link === '', 'Erase everything removes the link too');
  ok(p4.errors.length === 0, 'no page errors (the rest)', p4.errors);

  // An old 1.0.8 save upgrades cleanly; a bad block is reset
  ok(await page.evaluate(() => { const a = freshState(); delete a.gb; const n = normalize(a).gb; const b = freshState(); b.gb = 'x'; const m = normalize(b).gb; return n.link === '' && m.link === '' && m.conflict === null; }), 'a save with no or a bad gb block is repaired');
  // Dark mode screen
  if (SHOTS) { const d = await open(G, seed(3, { gb: { link: L, at: now, count: 3, sum: 'x' } }), { dark: true }); await settings(d); await d.screenshot({ path: path.join(SHOTS, 'settings-dark.png'), fullPage: true }); await d.evaluate(() => { S.gb = gbBlank(); render(); }); await d.screenshot({ path: path.join(SHOTS, 'settings-paste-dark.png'), fullPage: true }); }

  console.log(`\n${pass} passed, ${fail} failed`);
  await browser.close(); server.close(); process.exit(fail ? 1 : 0);
})();
