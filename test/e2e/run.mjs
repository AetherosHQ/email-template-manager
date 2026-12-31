// Drives the window through every feature, in a throwaway library. Outlook itself is not opened.
// By default the page runs in Safari's engine with the Rust code behind a local server (app/examples/serve.rs).
// On Windows, APP=<exe> tests the real app instead.
import { chromium, webkit } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'tm-e2e-'));
const L = path.join(root, 'Library'), Temp = path.join(root, 'Temp'), User = path.join(root, 'User'), Stub = path.join(root, 'stub.json');
mkdirSync(Temp);
const real = process.env.APP;
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
let child, browser, w, port;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function start() {
  if (real) {
    child = spawn(real, [], { env: { ...process.env, TM_USER_DATA: User, TM_LIBRARY: L, TM_TEST: Stub, TEMP: Temp, TMP: Temp, TM_PORT: '9333' }, stdio: 'inherit' });
    child.on('exit', (code) => { if (code) problems.push(`The app ended with code ${code}`); });
    for (let i = 0; !browser?.isConnected(); i++) { await sleep(500); try { browser = await chromium.connectOverCDP('http://127.0.0.1:9333'); } catch (e) { if (i > 60 || child.exitCode !== null) throw e; } }
    for (let i = 0; !(w = browser.contexts()[0]?.pages()[0]) && i < 40; i++) await sleep(250);
  } else {
    child = spawn(process.env.SERVE ?? 'app/target/debug/examples/serve', ['dist/ui', User, L, Temp], { stdio: ['ignore', 'pipe', 'inherit'] });
    port = await new Promise((ok) => child.stdout.once('data', (d) => ok(Number(d))));
    browser = await webkit.launch();
    w = await browser.newPage({ viewport: { width: 1360, height: 860 }, deviceScaleFactor: 2 });
    await w.addInitScript(() => { window.__TAURI_INTERNALS__ = { invoke: async (_c, { method, args }) => { if (method === 'ready') return null; if (method === 'close') { window.closed_ = true; return null; } const r = await (await fetch('/api', { method: 'POST', body: JSON.stringify({ method, args }) })).json(); if ('error' in r) throw new Error(`${method}: ${r.error}`); return r.ok; } }; });
    await w.goto(`http://127.0.0.1:${port}/`);
  }
  w.setDefaultTimeout(5000);
}
const native = (event, arg = '') => w.evaluate(([e, a]) => { window.dispatchEvent(new CustomEvent('native', { detail: [e, a] })); }, [event, arg]);
async function stop() {
  await native('closing');
  if (real) { if (child.exitCode === null) await new Promise((r) => child.once('exit', r)); } else { await w.waitForFunction(() => window.closed_); child.kill(); }
  await browser.close().catch(() => {});
}
const problems = [];
await start();
const listen = () => { w.on('response', (r) => { if (r.status() === 404 && !r.url().includes('example.com')) problems.push(`404 ${r.url()}`); }); w.on('pageerror', (e) => problems.push(e.message)); w.on('console', (m) => { if (m.type() === 'error' && !/inline event handler|status of 404|Content Security Policy|content security/i.test(m.text())) problems.push(m.text()); }); };
listen();
const ready = () => w.waitForSelector('html[data-ready]', { timeout: 20000 });
await ready();

let passed = 0, failed = 0;
const only = process.env.ONLY;
async function step(name, fn) {
  if (only && !name.includes(only) && !name.startsWith('*')) return;
  try { await fn(); passed++; console.log('ok   ', name); } catch (e) {
    failed++; console.log('FAIL ', name, '\n      ', String(e.message).split('\n').slice(0, 12).join('\n       '));
    try {
      if (shots) await w.screenshot({ path: path.join(shots, `fail-${failed}.png`) });
      await w.keyboard.press('Escape'); await w.evaluate(() => document.querySelectorAll('dialog').forEach((d) => d.close()));
    } catch { /* the window has already closed */ }
  }
}
const shot = (n) => shots && w.screenshot({ path: path.join(shots, `${n}.png`) });
const f = w.frameLocator('.canvas iframe');
const body = () => f.locator('body');
const raw = (p) => readFileSync(path.join(L, p), 'utf8');
const qp = (s) => Buffer.from(s.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
const html = (p) => qp(raw(p).split(/Content-Type: text\/html[^\n]*\r\n[^\n]*\r\n\r\n/)[1].split(/\r\n--=_/)[0]);
const saved = async () => { await w.evaluate(() => window.flushEdits()); };
const caretEnd = async () => { await w.evaluate(() => { const e = window.hugerte.activeEditor; e.focus(); e.selection.select(e.getBody(), true); e.selection.collapse(false); }); };
const selectText = (t) => w.evaluate((t) => { const e = window.hugerte.activeEditor; const wk = e.getDoc().createTreeWalker(e.getBody(), 4); while (wk.nextNode()) { const i = wk.currentNode.data.indexOf(t); if (i >= 0) { const r = e.getDoc().createRange(); r.setStart(wk.currentNode, i); r.setEnd(wk.currentNode, i + t.length); e.focus(); e.selection.setRng(r); return; } } throw new Error('no text ' + t); }, t);
const tool = (label) => w.locator(`.toolbar [aria-label="${label}"]`).click();
const stub = async (o) => (real ? writeFileSync(Stub, JSON.stringify(o)) : void await fetch(`http://127.0.0.1:${port}/stub`, { method: 'POST', body: JSON.stringify(o) }));
const menuPick = (label) => w.click(`.pop.menu >> text=${label}`);

await step('* create folder and template', async () => {
  await w.click('[aria-label="New folder"]'); await w.fill('dialog input', 'Invoices'); await w.click('dialog .primary');
  await w.click('.folder >> text=Invoices');
  await w.click('.actions >> text=New template'); await w.fill('dialog input', 'Invoice sent'); await w.keyboard.press('Enter');
  await w.waitForSelector('.doc-title:has-text("Invoice sent")');
  assert.ok(existsSync(path.join(L, 'Invoices/Invoice sent.emltpl')));
});
const T = 'Invoices/Invoice sent.emltpl';

await step('* typing, autosave and font on each paragraph', async () => {
  await w.fill('[aria-label="Subject"]', 'Invoice of {{today}}'); await w.fill('[aria-label="To"]', '{{client_email}}');
  await body().click(); await w.keyboard.type('Dear {{recipient_name}} client'); await w.keyboard.press('Enter'); await w.keyboard.type('Second line here');
  await w.waitForSelector('.status[data-state="saved"]', { timeout: 4000 });
  assert.match(html(T), /<p style="[^"]*font-family: Arial/); assert.match(html(T), /Dear \{\{recipient_name\}\}/); assert.doesNotMatch(html(T), /class="ph"|\u200b/);
  assert.match(raw(T), /To: \{\{client_email\}\}/); assert.match(raw(T), /X-Unsent: 1/);
  assert.equal(await f.locator('.ph').count(), 1);
});
await step('text formatting', async () => {
  await selectText('Second'); await tool('Bold'); await tool('Italic'); await tool('Underline'); await tool('Strikethrough');
  await tool('Font'); await w.click('.pop >> text=Georgia'); await tool('Size'); await w.click('.pop .line:text-is("18")');
  await tool('Text colour'); await w.click('.pop [title="#1e88e5"]'); await tool('Highlight'); await w.click('.pop [title="#fff59d"]');
  await selectText('line'); await tool('Centre'); await tool('Line spacing'); await w.click('.pop .line:text-is("1.5")'); await tool('Paragraph background'); await w.click('.pop [title="#dcedff"]');
  await saved(); const h = html(T);
  for (const r of [/<strong>/, /<em>/, /underline/, /line-through|<s>/, /font-family: Georgia/, /18pt/, /(rgb\(30, 136, 229\)|#1e88e5)/i, /(rgb\(255, 245, 157\)|#fff59d)/i, /text-align: center/, /line-height: 1\.5/, /(rgb\(220, 237, 255\)|#dcedff)/i]) assert.match(h, r);
});
await step('lists, indents, links, clear formatting', async () => {
  await caretEnd(); await w.keyboard.press('Enter'); await tool('Clear formatting'); await w.keyboard.type('item one'); await tool('Bulleted list'); await tool('Increase indent');
  await w.keyboard.press('Enter'); await w.keyboard.type('go here'); await selectText('here'); await tool('Link'); await w.fill('dialog input >> nth=0', 'example.com/?v={{vat_number}}'); await w.keyboard.press('Enter');
  await selectText('item'); await tool('Link'); await w.fill('dialog input >> nth=0', 'a@example.com'); await w.keyboard.press('Enter');
  await saved(); assert.match(html(T), /<ul/); assert.match(html(T), /href="https:\/\/example\.com\/\?v=\{\{vat_number\}\}"/); assert.match(html(T), /<a href="mailto:a@example\.com"[^>]*>item<\/a>/);
});
await step('tables: insert, rows, columns, merge, split, cell settings', async () => {
  await caretEnd(); await w.keyboard.press('Enter'); await w.keyboard.press('Enter'); await tool('Table'); await w.click('[aria-label="3 × 3"]');
  assert.equal(await f.locator('table tr').count(), 3);
  await f.locator('td').first().click({ position: { x: 14, y: 12 } }); await w.keyboard.type('VAT'); await tool('Table'); await shot('table'); await w.click('.pop >> text=Row below'); await tool('Table'); await w.click('.pop >> text=Column right');
  assert.equal(await f.locator('td').count(), 16); assert.match(await f.locator('tr:nth-child(2) td').first().getAttribute('style'), /border/);
  const a = await f.locator('td').first().boundingBox(), b = await f.locator('td').nth(1).boundingBox();
  await w.mouse.move(a.x + 20, a.y + 8); await w.mouse.down(); await w.mouse.move(b.x + 20, b.y + 8, { steps: 6 }); await w.mouse.up();
  assert.equal(await f.locator('td[data-mce-selected]').count(), 2); await tool('Table'); await w.click('.pop >> text=Merge cells'); assert.equal(await f.locator('td[colspan="2"]').count(), 1);
  await f.locator('td').first().click({ position: { x: 14, y: 12 } }); await tool('Table'); await w.locator('.pop input').first().fill('12'); await w.locator('.pop input').first().press('Tab');
  await w.keyboard.press('Escape'); await tool('Table'); await w.click('.pop >> text=Split cell'); assert.equal(await f.locator('td[colspan="2"]').count(), 0);
  await tool('Table'); await w.locator('.pop .pair button').click(); await w.click('.pop [title="#ffe9b3"]');
  await saved(); assert.match(html(T), /padding: 12px/); assert.match(html(T), /<td[^>]*>(&nbsp;|\u00a0)<\/td>/); assert.match(html(T), /bgcolor="#ffe9b3"/);
});
await step('borders per side and for the whole table', async () => {
  await f.locator('td').first().click({ position: { x: 14, y: 12 } }); await tool('Borders'); await shot('borders'); await w.locator('.pop input[type=number]').fill('3'); await w.selectOption('.pop select', 'dashed'); await w.click('.pop .side:has-text("Bottom")');
  const edge = (n, side) => f.locator('td').nth(n).evaluate((c, side) => `${c.style.getPropertyValue(`border-${side}-width`)} ${c.style.getPropertyValue(`border-${side}-style`)}`, side);
  assert.equal(await edge(0, 'bottom'), '3px dashed'); assert.equal(await edge(4, 'top'), '3px dashed'); assert.equal(await edge(0, 'right'), '1px solid');
  await w.click('.pop >> text=Whole table'); await w.click('.pop .side:has-text("None")'); assert.match(await edge(5, 'top'), /none/); assert.match(await edge(0, 'bottom'), /none/);
  await w.selectOption('.pop select', 'double'); await w.click('.pop .side:has-text("Outside")'); assert.equal(await edge(0, 'top'), '3px double'); assert.match(await edge(0, 'right'), /none/); assert.equal(await edge(15, 'bottom'), '3px double');
  await w.keyboard.press('Escape');
});
await step('undo and redo', async () => {
  const before = await body().innerHTML(); await caretEnd(); await w.keyboard.type(' zzz'); await tool('Undo'); assert.doesNotMatch(await body().innerText(), /zzz/); await tool('Redo'); assert.match(await body().innerText(), /zzz/); await tool('Undo'); void before;
});
await step('images: SVG conversion, size, description, embedding', async () => {
  const svg = path.join(root, 'logo.svg');
  writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><defs><linearGradient id="g"><stop stop-color="#940074"/><stop offset="1" stop-color="#13014e"/></linearGradient></defs><rect x="10" width="180" height="100" fill="url(#g)"/></svg>');
  await caretEnd(); await tool('Image');
  const [chooser] = await Promise.all([w.waitForEvent('filechooser'), w.click('.pop >> text=Insert image')]); await chooser.setFiles(svg);
  await w.waitForSelector('dialog .picture img'); await shot('svg'); await w.fill('dialog input[type=number]', '160'); await w.click('dialog .primary');
  const img = f.locator('img').first(); await img.waitFor(); assert.equal(await img.evaluate((i) => i.decode().then(() => `${i.naturalWidth}x${i.naturalHeight}`)), '1200x600'); assert.equal(await img.getAttribute('height'), '80');
  await img.click(); await tool('Image'); await w.locator('.pop input').nth(1).fill('Company logo'); await w.locator('.pop input').nth(1).press('Tab'); await w.keyboard.press('Escape');
  await saved(); assert.match(html(T), /<img[^>]*src="cid:[^"]+"/); assert.match(html(T), /alt="Company logo"/); assert.match(raw(T), /Content-Type: image\/png/); assert.doesNotMatch(raw(T), /image\/svg|<svg/); assert.doesNotMatch(html(T), /blob:|data:/);
});
await step('* placeholders: values, dates, chips', async () => {
  await w.click('.side-foot >> text=Placeholders'); const vat = w.locator('.value-row').nth(1); assert.equal(await vat.locator('input').first().inputValue(), 'vat_number');
  await vat.locator('textarea').fill('IT01234567890'); await w.click('dialog >> text=Add placeholder'); await w.locator('.value-row').last().locator('input').first().fill('today'); assert.match(await w.locator('.value-row').last().innerText(), /already used/); await w.locator('.value-row').last().locator('input').first().fill('iban'); await w.locator('.value-row').last().locator('textarea').fill('IT60\nX054'); await shot('values'); await w.click('dialog .primary');
  await caretEnd(); await w.keyboard.press('Enter'); await w.keyboard.type('VAT '); await w.click('.toolbar .labelled'); await shot('placeholders'); await w.click('.pop >> text=vat_number');
  await w.keyboard.type(' due '); await w.click('.toolbar .labelled'); await w.click('.pop .line:has-text("Date") >> nth=0'); await w.fill('.pop input', '30'); await w.selectOption('.pop select >> nth=0', 'd MMMM yyyy'); await w.selectOption('.pop select >> nth=1', 'it'); await shot('date'); await w.click('.pop .primary');
  await saved(); assert.match(html(T), /VAT \{\{vat_number\}\} due \{\{today\+30:d MMMM yyyy:it\}\}/);
  await f.locator('.ph', { hasText: 'today' }).click(); assert.equal(await w.locator('.pop input').inputValue(), '30'); await w.fill('.pop input', '10'); await w.click('.pop .primary'); await saved(); assert.match(html(T), /today\+10:d/);
});
await step('open in Outlook: asks, fills, leaves the template alone', async () => {
  const before = raw(T); await w.click('.actions >> text=Open in Outlook'); await w.waitForSelector('dialog:has-text("Fill in the blanks")'); await shot('ask');
  const labels = await w.locator('dialog label').allInnerTexts(); assert.deepEqual(labels.sort(), ['client email', 'recipient name']);
  await w.locator('dialog .field', { hasText: 'client email' }).locator('textarea').fill('c@example.com'); await w.locator('dialog .field', { hasText: 'recipient name' }).locator('textarea').fill('Ada & Co'); await w.click('dialog .primary');
  await w.waitForSelector('.toast:has-text("Opened in Outlook")'); assert.equal(raw(T), before);
  const box = path.join(Temp, 'email-template-manager'); const dir = readdirSync(box)[0]; const file = path.join(box, dir, readdirSync(path.join(box, dir))[0]);
  assert.ok(file.endsWith(process.platform === 'darwin' ? '.emltpl' : '.eml')); const out = qp(readFileSync(file, 'utf8')); assert.match(out, /To: c@example\.com/); assert.match(out, /Ada &amp; Co/); assert.match(out, /IT01234567890/); assert.match(out, /Subject: Invoice of \d\d\/\d\d\/\d{4}/); assert.doesNotMatch(out, /\{\{/);
});
await step('preview', async () => { await w.click('.actions >> text=Preview'); const p = w.frameLocator('.preview'); await p.locator('text=IT01234567890').waitFor(); await shot('preview'); await w.keyboard.press('Escape'); });
await step('renaming a value updates templates', async () => {
  await w.click('.side-foot >> text=Placeholders'); await w.locator('.value-row').nth(1).locator('input').first().fill('tax_id'); await w.click('dialog .primary'); await w.click('dialog.confirm .primary'); await sleep(900);
  assert.match(html(T), /\{\{tax_id\}\}/); assert.doesNotMatch(html(T), /vat_number/); await f.locator('.ph', { hasText: 'tax_id' }).waitFor();
});
const code = () => w.evaluate(() => document.querySelector('.cm-content').cmTile?.view?.state.doc.toString() ?? document.querySelector('.cm-content').cmView.view.state.doc.toString());
await step('HTML view: indented code, live both ways, layout unchanged', async () => {
  const text = () => body().evaluate((b) => b.innerText.replace(/[\u200b\s]+/g, ' ')); const size = () => f.locator('table').last().evaluate((t) => [t.offsetWidth, t.offsetHeight].join());
  const [t0, s0] = [await text(), await size()]; await saved(); const h0 = html(T);
  await w.click('[data-view="code"]'); await w.waitForSelector('.cm-content'); assert.equal(await w.isVisible('.middle'), false); await shot('html');
  const c = await code(); assert.doesNotMatch(c, /base64/); assert.match(c, /\n +<tr>\n +<td/); assert.match(c, /embedded:1/);
  await w.click('.cm-content'); await w.keyboard.press(mod === 'Meta' ? 'Meta+ArrowDown' : 'Control+End'); await w.keyboard.press('Enter'); await w.keyboard.insertText('<p onclick="x()">From source<script>1</script></p>');
  await f.locator('p:has-text("From source")').waitFor({ timeout: 2000 }); await saved(); assert.match(html(T), /From source/); assert.doesNotMatch(html(T), /onclick|<script|>\s*\n\s*<td/); assert.match(html(T), /src="cid:/);
  await native('command', 'undo'); await f.locator('p:has-text("From source")').waitFor({ state: 'detached', timeout: 2000 });
  await caretEnd(); await w.keyboard.type(' both ways'); await w.waitForFunction(() => document.querySelector('.cm-content').textContent.includes('both ways'), null, { timeout: 3000 }).catch(async () => assert.match(await code(), /both ways/));
  for (let i = 0; i < 10; i++) await w.keyboard.press('Backspace');
  await w.click('[data-view="design"]'); await w.waitForSelector('.middle'); assert.equal(await text(), t0); assert.equal(await size(), s0); await saved(); void h0;
});
await step('import, search, export', async () => {
  const src = path.join(root, 'Pack'); mkdirSync(path.join(src, 'Sub'), { recursive: true });
  const m = 'Subject: Buone feste\r\nX-Unsent: 1\r\nX-Priority: 1\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n--b\r\nContent-Type: text/html\r\n\r\n<html><body style="font-family:Verdana"><p>Auguri</p><img src="https://example.com/x.png"></body></html>\r\n--b\r\nContent-Type: application/pdf\r\nContent-Disposition: attachment; filename=a.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\nUERG\r\n--b--\r\n';
  writeFileSync(path.join(src, 'Sub', 'Feste.emltpl'), m); writeFileSync(path.join(src, 'x.txt'), 'x'); await stub({ files: src }); await w.click('.folder >> nth=0'); await w.click('.actions >> text=Import');
  await w.waitForSelector('.toast:has-text("1 template imported")'); await w.waitForSelector('.notice:has-text("Images from the web")'); await w.waitForSelector('.file:has-text("a.pdf")'); await shot('imported'); const img = f.locator('img'); const rule = () => w.evaluate(async () => (await fetch(location.href)).headers.get('content-security-policy')); assert.doesNotMatch(await rule(), /https:/); await w.click('.notice >> text=Show images'); await w.waitForSelector('.notice', { state: 'detached' }); await ready(); assert.match(await rule(), /blob: https:/); await w.waitForSelector('.doc-title:has-text("Feste")'); assert.equal(await img.count(), 1);
  assert.equal(raw('Pack/Sub/Feste.emltpl'), m); await caretEnd(); await w.keyboard.type('!'); await saved(); assert.match(raw('Pack/Sub/Feste.emltpl'), /X-Priority: 1/); assert.match(raw('Pack/Sub/Feste.emltpl'), /UERG/); assert.match(html('Pack/Sub/Feste.emltpl'), /<p style="font-family: Verdana/);
  await w.fill('[aria-label="Search templates"]', 'auguri feste'); await w.waitForTimeout(300); assert.equal(await w.locator('.item').count(), 1); await w.fill('[aria-label="Search templates"]', ''); await w.waitForTimeout(300); assert.equal(await w.locator('.item').count(), 1);
  const out = path.join(root, 'Out'); mkdirSync(out); await stub({ folder: out }); await w.click('.folder:has-text("Pack")', { button: 'right' }); await shot('menu'); await menuPick('Export'); await w.click('dialog >> text=Keep placeholders'); await w.waitForSelector('.toast:has-text("exported")'); assert.ok(existsSync(path.join(out, 'Pack/Sub/Feste.emltpl')));
});
await step('rename, duplicate, drag to folder, delete, undo', async () => {
  await w.click('.folder >> nth=0'); await w.click('.item:has-text("Feste")', { button: 'right' }); await menuPick('Duplicate'); await w.waitForSelector('.doc-title:has-text("Feste copy")');
  await w.click('.doc-title'); await w.fill('dialog input', 'Pasqua'); await w.keyboard.press('Enter'); await w.waitForSelector('.item:has-text("Pasqua")'); assert.ok(existsSync(path.join(L, 'Pack/Sub/Pasqua.emltpl')));
  await w.dragAndDrop('.item:has-text("Pasqua")', '.folder:has-text("Invoices")'); await w.waitForTimeout(500); assert.ok(existsSync(path.join(L, 'Invoices/Pasqua.emltpl')));
  await w.click('.item:has-text("Pasqua")', { button: 'right' }); await menuPick('Move to Trash'); await w.waitForSelector('.toast >> text=Undo'); assert.ok(!existsSync(path.join(L, 'Invoices/Pasqua.emltpl'))); await w.click('.toast >> text=Undo'); await w.waitForSelector('.item:has-text("Pasqua")'); assert.ok(existsSync(path.join(L, 'Invoices/Pasqua.emltpl')));
  await w.click('.folder:has-text("Pack")', { button: 'right' }); await menuPick('Move to Trash'); await w.click('dialog.confirm .primary'); await sleep(500); assert.ok(!existsSync(path.join(L, 'Pack')));
});
await step('save, duplicate and delete on the open template', async () => {
  await w.click('.folder >> nth=0'); await w.click('.item:has-text("Pasqua")'); await w.waitForSelector('.doc-title:has-text("Pasqua")'); await caretEnd(); await w.keyboard.type(' quick'); await w.click('.doc-actions >> text=Save'); await w.waitForSelector('.status[data-state="saved"]', { timeout: 700 }); assert.match(html('Invoices/Pasqua.emltpl'), /quick/);
  await w.click('.doc-actions >> text=Duplicate'); await w.waitForSelector('.doc-title:has-text("Pasqua copy")'); assert.match(html('Invoices/Pasqua copy.emltpl'), /quick/); await shot('actions');
  await w.click('.doc-actions >> text=Delete'); await w.waitForSelector('.toast >> text=Undo'); assert.ok(!existsSync(path.join(L, 'Invoices/Pasqua copy.emltpl'))); assert.ok(await w.isVisible('.blank'));
  await w.click('.toast >> text=Undo'); await w.waitForSelector('.doc-title:has-text("Pasqua copy")');
  await w.setViewportSize({ width: 980, height: 640 }); await shot('narrow'); assert.ok(await w.evaluate(() => { return ['.doc-head > .icon-btn', '.top .primary'].every((q) => document.querySelector(q).getBoundingClientRect().right <= innerWidth - 8); })); await w.setViewportSize({ width: 1360, height: 860 });
});
await step('changes in Finder appear', async () => { writeFileSync(path.join(L, 'Outside.emltpl'), 'Subject: Outside\r\nContent-Type: text/html\r\n\r\n<p>hi</p>'); if (!real) await native('changed'); await w.click('.folder >> nth=0'); await w.waitForSelector('.item:has-text("Outside")', { timeout: 4000 }); });
await step('typing around a placeholder at the end of a line', async () => {
  await w.click('.item:has-text("Invoice sent")'); await w.waitForSelector('.doc-title:has-text("Invoice sent")'); await sleep(300); const p = f.locator('p', { hasText: 'due' }).or(f.locator('li', { hasText: 'due' })).last();
  const c = await p.locator('.ph').last().boundingBox();
  await w.mouse.click(c.x + c.width + 60, c.y + c.height / 2); await w.keyboard.type(' clicked'); await saved(); assert.match(html(T), /today\+10[^}]*\}\}( |&nbsp;|\u00a0)clicked/);
  for (let i = 0; i < 8; i++) await w.keyboard.press('Backspace'); await saved(); assert.match(html(T), /today\+10[^}]*\}\}<\//);
  await w.evaluate(() => document.querySelectorAll('.item')[0].focus()); await p.click({ position: { x: 6, y: 6 } }); await w.keyboard.press(mod === 'Meta' ? 'Meta+ArrowRight' : 'End'); await w.keyboard.type(" keyed"); await saved(); assert.match(html(T), /today\+10[^}]*\}\}( |&nbsp;|\u00a0)keyed/);
});
await step('settings and dark theme', async () => { await w.click('.side-foot >> text=Settings'); await w.selectOption('dialog select >> nth=0', 'dark'); await shot('settings'); await w.keyboard.press('Escape'); await w.click('.item:has-text("Invoice sent")'); await w.waitForTimeout(300); assert.equal(await w.evaluate(() => document.documentElement.dataset.theme), 'dark'); await shot('dark'); await w.click('.brand'); await w.waitForSelector('dialog.about'); await shot('about'); await w.keyboard.press('Escape'); });
await step('* edits made just before closing are kept', async () => {
  await w.click('.item:has-text("Invoice sent")'); await sleep(300); await caretEnd(); await w.keyboard.type(' last words'); await stop(); assert.match(html(T), /last words/);
  await start(); listen(); await ready(); assert.ok(statSync(path.join(User, 'settings.json')).size > 0); await stop();
});
console.log(`\n${passed} passed, ${failed} failed`);
if (problems.length) console.log('Window errors:', [...new Set(problems)].join('\n'));
process.exit(failed || problems.length ? 1 : 0);
