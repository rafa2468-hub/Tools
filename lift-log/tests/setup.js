// Setup page (backup/index.html): the Copy button puts exactly backup/Code.gs on the clipboard, the fallback works
// when the clipboard is blocked, a failed load says so, and the page has no errors.
// Usage: node setup.js <app folder> <chrome.exe> [screenshot folder]
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright-core');
const APP = path.resolve(process.argv[2]), CHROME = process.argv[3], SHOTS = process.argv[4];
const TYPES = { '.html': 'text/html', '.png': 'image/png' };
let pass = 0, fail = 0;
const ok = (c, n, x) => { if (c) { pass++; console.log('PASS', n); } else { fail++; console.log('FAIL', n, JSON.stringify(x === undefined ? '' : x)); } };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p.endsWith('/')) p += 'index.html';
  const f = path.join(APP, p);
  if (!f.startsWith(APP) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  // GitHub Pages serves .gs as application/octet-stream; do the same.
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res);
});
// Compared with LF endings: a Windows checkout (core.autocrlf) gives Code.gs CRLF, while Pages serves the LF blob.
const CODE = fs.readFileSync(path.join(APP, 'backup', 'Code.gs'), 'utf8').replace(/\r\n/g, '\n');
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const BASE = `http://127.0.0.1:${server.address().port}`, URL = BASE + '/backup/';
  const b = await chromium.launch({ executablePath: CHROME, headless: true });
  const shot = async (p, name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await p.screenshot({ path: path.join(SHOTS, name), fullPage: true }); } };
  const open = async (opts = {}) => {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, colorScheme: opts.dark ? 'dark' : 'light', ...(opts.ctx || {}) });
    if (opts.clip !== false) await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
    const p = await ctx.newPage(); p.errs = [];
    p.on('pageerror', e => p.errs.push(String(e))); p.on('console', m => { if (m.type() === 'error') p.errs.push(m.text()); });
    if (opts.init) await p.addInitScript(opts.init);
    if (opts.route) await p.route('**/backup/Code.gs', opts.route);
    await p.goto(URL); return p;
  };

  // 1. Normal copy
  let p = await open();
  await p.waitForFunction(() => !document.querySelector('#copy').disabled, null, { timeout: 5000 }).catch(() => { });
  ok(await p.locator('#copy').isEnabled(), 'button enabled once the script has loaded');
  ok((await p.locator('#code').inputValue()).replace(/\r\n/g, '\n') === CODE, 'the shown script equals Code.gs exactly');
  await p.locator('#copy').click(); await p.waitForTimeout(200);
  const clip = await p.evaluate(() => navigator.clipboard.readText());
  // The Windows clipboard turns LF into CRLF on the way back out; the Apps Script editor turns it back (checked 2026-12-12).
  const crs = (clip.match(/\r\n/g) || []).length;
  ok(clip.replace(/\r\n/g, '\n') === CODE && (crs === 0 || crs === (CODE.match(/\n/g) || []).length), 'Copy puts exactly Code.gs on the clipboard', { got: clip.length, want: CODE.length, crs });
  ok(/Copied\. Now go to step 2\./.test(await p.locator('#status').innerText()), 'says Copied');
  ok(await p.locator('a[href="https://script.new"]').getAttribute('target') === '_blank', 'script.new link opens a new tab');
  const steps = await p.locator('ol.steps').evaluateAll(ls => ls.map(l => l.children.length));
  ok(steps[0] === 10 && steps[1] === 4, '10 computer steps and 4 phone steps', steps);
  ok(/Step 8|step 8/.test(await p.locator('dl').innerText()) && /Who has access/.test(await p.locator('ol.steps').first().locator('li').nth(7).innerText()), 'troubleshooting points at step 8, which is Who has access');
  ok(p.errs.length === 0, 'no page errors', p.errs);
  await shot(p, 'setup-light.png'); await p.context().close();

  // 2. Dark mode renders
  p = await open({ dark: true });
  await p.waitForFunction(() => !document.querySelector('#copy').disabled, null, { timeout: 5000 }).catch(() => { });
  const bg = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
  ok(bg === 'rgb(15, 15, 19)', 'dark background in dark mode', bg);
  ok(p.errs.length === 0, 'no page errors in dark mode', p.errs);
  await shot(p, 'setup-dark.png'); await p.context().close();

  // 3. Clipboard blocked: falls back to the selected box
  p = await open({ clip: false, init: () => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('blocked')) } }); document.execCommand = () => false; } });
  await p.waitForFunction(() => !document.querySelector('#copy').disabled, null, { timeout: 5000 }).catch(() => { });
  await p.locator('#copy').click(); await p.waitForTimeout(200);
  const sel = await p.evaluate(() => { const t = document.querySelector('#code'); return { open: document.querySelector('#show').open, all: t.selectionStart === 0 && t.selectionEnd === t.value.length && t.value.length > 0, focus: document.activeElement === t }; });
  ok(sel.open && sel.all && sel.focus, 'blocked clipboard: script box opens with everything selected', sel);
  ok(/blocked the copy.*press Cmd\+C \(on Windows, Ctrl\+C\)/.test(await p.locator('#status').innerText()), 'blocked clipboard: says press Cmd+C, Ctrl+C on Windows');
  const paste = p.locator('ol.steps').first().locator('li').nth(2).locator('p');
  ok(/⌘ Cmd\+A.*⌘ Cmd\+V/.test(await paste.nth(0).innerText()) && /^On Windows: Ctrl\+A, then Ctrl\+V\.$/.test(await paste.nth(1).innerText()), 'paste step leads with the Mac keys, Windows keys below');
  await shot(p, 'setup-blocked.png'); await p.context().close();

  // 4. Script fails to load
  p = await open({ route: r => r.fulfill({ status: 404, body: '' }) });
  await p.waitForTimeout(400);
  ok(await p.locator('#copy').isDisabled(), 'failed load: button stays disabled');
  ok(/Couldn't load the script/.test(await p.locator('#status').innerText()), 'failed load: says so');
  await p.context().close();

  // 5. Wrong content (for example an HTML error page) is not offered for copying
  p = await open({ route: r => r.fulfill({ status: 200, body: '<html>not it</html>' }) });
  await p.waitForTimeout(400);
  ok(await p.locator('#copy').isDisabled() && (await p.locator('#code').inputValue()) === '', 'wrong content: nothing offered to copy');
  await p.context().close();

  // 6. Phone width: no sideways scrolling
  p = await open({ ctx: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } });
  await p.waitForTimeout(300);
  const wide = await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  ok(wide, 'fits a phone screen without sideways scrolling');
  await shot(p, 'setup-phone.png'); await p.context().close();

  await b.close(); server.close();
  console.log(`${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(2); });
