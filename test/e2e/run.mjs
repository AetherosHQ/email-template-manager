// Drives the window through every feature, in a throwaway library. Outlook itself is not opened.
// By default the page runs in Safari's engine with the Rust code behind a local server (app/examples/serve.rs).
// On Windows, APP=<exe> tests the real app instead.
import { chromium, webkit } from 'playwright-core';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const root = mkdtempSync(path.join(realpathSync(tmpdir()), 'tm-e2e-'));
const L = path.join(root, 'Library'), Temp = path.join(root, 'Temp'), User = path.join(root, 'User'), Stub = path.join(root, 'stub.json');
mkdirSync(Temp);
const real = process.env.APP;
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
// What the real Mac window calls itself. Playwright's own name differs, and the editor component reads it.
const MAC_WINDOW = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)';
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
    w = await browser.newPage({ viewport: { width: Number(process.env.WIDTH) || 1360, height: Number(process.env.HEIGHT) || 860 }, deviceScaleFactor: 2, userAgent: MAC_WINDOW });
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
const side = (label) => w.locator(`.inspector [aria-label="${label}"]`);
const put = async (label, v) => { await side(label).fill(String(v)); await side(label).press('Enter'); await sleep(120); };
const press = async (text) => { await w.locator('.inspector button', { hasText: new RegExp(`^\\s*${text}\\s*$`) }).first().click(); await sleep(120); };
const menuPick = (label) => w.click(`.pop.menu >> text=${label}`);

await step('* create folder and template', async () => {
  await w.click('[aria-label="New folder"]'); await w.fill('dialog input', 'Invoices'); await w.click('dialog .primary');
  await w.click('.folder:has-text("Invoices")');
  await w.click('.actions >> text=New template'); await w.fill('.gallery .input', 'Invoice sent'); await w.keyboard.press('Enter');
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
  await tool('Font'); if (real) await w.locator('.pop .cap').nth(1).waitFor({ timeout: 60000 }); await w.click('.pop >> text=Georgia'); await tool('Size'); await w.click('.pop .line:text-is("18")');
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
  await f.locator('td').first().click({ position: { x: 14, y: 12 } }); await w.keyboard.type('VAT'); await w.waitForSelector('.inspector:not([hidden])'); await shot('table');
  assert.equal(await f.locator('.mce-resizehandle').count(), 4); await press('Row below'); await press('Column right');
  assert.equal(await f.locator('td').count(), 16); assert.match(await f.locator('tr:nth-child(2) td').first().getAttribute('style'), /border/);
  const a = await f.locator('td').first().boundingBox(), b = await f.locator('td').nth(1).boundingBox();
  await w.mouse.move(a.x + 20, a.y + 8); await w.mouse.down(); await w.mouse.move(b.x + 20, b.y + 8, { steps: 6 }); await w.mouse.up(); await sleep(120);
  assert.equal(await f.locator('td[data-mce-selected]').count(), 2); await press('Merge cells'); assert.equal(await f.locator('td[colspan="2"]').count(), 1);
  await press('Split cell'); assert.equal(await f.locator('td[colspan="2"]').count(), 0);
  await f.locator('td').first().click({ position: { x: 14, y: 12 } }); await sleep(120); await put('Padding: Top', 12); await side('Cell background').click(); await w.click('.pop [title="#ffe9b3"]');
  await saved(); assert.match(html(T), /padding: 12px/); assert.match(html(T), /<td[^>]*>(&nbsp;|\u00a0)<\/td>/); assert.match(html(T), /bgcolor="#ffe9b3"/);
});
await step('table sidebar: size, position, spacing, rows and columns of cells, outer tables', async () => {
  const t = f.locator('table').first(), css = (el, p) => el.evaluate((e, p) => e.style.getPropertyValue(p), p);
  await put('Table width', 500); assert.equal(await css(t, 'width'), '500px'); assert.equal(await t.getAttribute('width'), '500'); assert.ok(await t.evaluate((e) => e.offsetWidth <= 502));
  await w.selectOption('.inspector [aria-label="Unit"]', '%'); await sleep(120); assert.equal(await css(t, 'width'), '100%'); assert.match(await f.locator('td').first().getAttribute('width'), /%/);
  await w.selectOption('.inspector [aria-label="Unit"]', 'px'); await sleep(120); await put('Table width', 560);
  await side('Table position').locator('[aria-label="Centre"]').click(); await sleep(120); assert.equal(await t.getAttribute('align'), 'center'); await side('Table position').locator('[aria-label="Left"]').click(); await sleep(120); assert.equal(await t.getAttribute('align'), null);
  await put('Cell spacing', 6); assert.equal(await t.getAttribute('cellspacing'), '6'); assert.equal(await css(t, 'border-collapse'), 'separate'); await put('Cell spacing', 0); assert.equal(await css(t, 'border-collapse'), 'collapse');
  await press('Row'); await side('Text position').locator('[aria-label="Centre"]').click(); await sleep(120); assert.equal(await f.locator('tr').first().locator('td[align="center"]').count(), 4); assert.equal(await f.locator('td[align="center"]').count(), 4);
  await press('Column'); await put('Cell height', 40); assert.equal(await f.locator('td[height="40"]').count(), 4); await shot('table-column'); await press('Cell');
  await put('Padding: Top', 12); await side('Padding').count(); await saved(); assert.doesNotMatch(html(T), /class="frame|data-mce/);
  // A table inside a cell: the path at the top of the sidebar leads to the outer one.
  await w.evaluate(() => { const e = hugerte.activeEditor; e.undoManager.transact(() => { e.dom.setHTML(e.getBody().querySelectorAll('td')[15], '<table width="60"><tbody><tr><td>inner</td></tr></tbody></table>'); }); });
  await f.locator('td', { hasText: /^inner$/ }).last().click(); await sleep(120); assert.equal(await w.locator('.crumbs button').count(), 2); await w.click('.crumbs button >> nth=0'); await sleep(120);
  assert.equal(await side('Table width').inputValue(), '560'); assert.equal(await w.locator('.crumbs button').count(), 1);
  await tool('Undo'); await f.locator('td').first().click({ position: { x: 14, y: 12 } }); await sleep(120);
  await w.locator('.inspector button:has-text("Duplicate")').click(); await sleep(120); assert.equal(await f.locator('table').count(), 2); await press('Delete table'); assert.equal(await f.locator('table').count(), 1);
  await f.locator('td').first().click({ position: { x: 14, y: 12 } }); await sleep(120);
});
await step('borders per side and for the whole table', async () => {
  await put('Line width', 3); await w.selectOption('.inspector [aria-label="Style"]', 'dashed'); await press('Bottom'); await shot('borders');
  const edge = (n, side) => f.locator('td').nth(n).evaluate((c, side) => `${c.style.getPropertyValue(`border-${side}-width`)} ${c.style.getPropertyValue(`border-${side}-style`)}`, side);
  assert.equal(await edge(0, 'bottom'), '3px dashed'); assert.equal(await edge(4, 'top'), '3px dashed'); assert.equal(await edge(0, 'right'), '1px solid');
  const at = (text) => w.locator('.inspector .side', { hasText: text }).click().then(() => sleep(120));
  await side('Apply to').locator('text=All').click(); await at('None'); assert.match(await edge(5, 'top'), /none/); assert.match(await edge(0, 'bottom'), /none/);
  await w.selectOption('.inspector [aria-label="Style"]', 'double'); await at('Outside'); assert.equal(await edge(0, 'top'), '3px double'); assert.match(await edge(0, 'right'), /none/); assert.equal(await edge(15, 'bottom'), '3px double');
});
await step('undo and redo', async () => {
  const before = await body().innerHTML(); await caretEnd(); await w.keyboard.type(' zzz'); await tool('Undo'); assert.doesNotMatch(await body().innerText(), /zzz/); await tool('Redo'); assert.match(await body().innerText(), /zzz/); await tool('Undo'); void before;
});
await step('images: SVG conversion, size, description, embedding', async () => {
  const svg = path.join(root, 'logo.svg');
  writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><defs><linearGradient id="g"><stop stop-color="#940074"/><stop offset="1" stop-color="#13014e"/></linearGradient></defs><rect x="10" width="180" height="100" fill="url(#g)"/></svg>');
  await caretEnd();
  const [chooser] = await Promise.all([w.waitForEvent('filechooser'), tool('Insert image')]); await chooser.setFiles(svg);
  await w.waitForSelector('dialog .picture img'); await shot('svg'); await w.fill('dialog input[type=number]', '160'); await w.click('dialog .primary');
  const img = f.locator('img').first(); await img.waitFor(); assert.equal(await img.evaluate((i) => i.decode().then(() => `${i.naturalWidth}x${i.naturalHeight}`)), '1200x600'); assert.equal(await img.getAttribute('height'), null); assert.ok(Math.abs(await img.evaluate((i) => i.offsetWidth / i.offsetHeight) - 2) < 0.03);
  await img.click(); await sleep(150); assert.equal(await f.locator('.mce-resizehandle').count(), 4); await put('Description', 'Company logo'); await shot('image');
  // An arrow over the image, selected or not, and the text cursor over text.
  const cursor = (l) => l.evaluate((e) => getComputedStyle(e).cursor); assert.equal(await cursor(img), 'default'); assert.match(await cursor(f.locator('td').first()), /text|auto/);
  await saved(); assert.match(html(T), /<img[^>]*src="cid:[^"]+"/); assert.match(html(T), /alt="Company logo"/); assert.match(raw(T), /Content-Type: image\/png/); assert.doesNotMatch(raw(T), /image\/svg|<svg/); assert.doesNotMatch(html(T), /blob:|data:/);
});
await step('image sidebar: size, position, border, link, replace, download, copy, handles', async () => {
  const img = f.locator('img').first(), at = (n) => img.getAttribute(n), css = (p) => img.evaluate((e, p) => e.style.getPropertyValue(p), p);
  await put('Image width', 200); assert.deepEqual([await at('width'), await at('height'), await css('height')], ['200', null, 'auto']); await put('Image height', 80); assert.equal(await at('width'), '160');
  await press('Keep proportions'); await put('Image height', 120); assert.equal(await at('width'), '160'); await put('Image height', 80); await press('Keep proportions');
  await side('Line width').fill('2'); await side('Line width').press('Enter'); await sleep(120); assert.match(await at('style'), /border: 2px solid/); await put('Rounded corners', 8); assert.equal(await css('border-radius'), '8px'); await put('Line width', 0); await put('Rounded corners', 0); assert.doesNotMatch(await at('style') ?? '', /2px|8px/);
  await w.selectOption('.inspector [aria-label="Text wrap"]', 'left'); await sleep(120); assert.equal(await at('align'), 'left'); assert.equal(await css('margin-right'), '12px'); await w.selectOption('.inspector [aria-label="Text wrap"]', 'none'); await sleep(120); assert.equal(await at('align'), null);
  await side('Image position').locator('[aria-label="Centre"]').click(); await sleep(120); assert.equal(await img.evaluate((e) => getComputedStyle(e.parentElement).textAlign.replace('-webkit-', '')), 'center'); await side('Image position').locator('[aria-label="Left"]').click(); await sleep(120);
  await w.click('.inspector .link'); await w.fill('dialog input', 'example.com/logo'); await w.keyboard.press('Enter'); await sleep(200); assert.equal(await f.locator('a[href="https://example.com/logo"] img').count(), 1);
  await img.click(); await sleep(150); await stub({ folder: root }); await press('Download'); await w.waitForSelector('.toast:has-text("Image saved")'); assert.equal(readFileSync(path.join(root, 'Company logo.png')).subarray(1, 4).toString(), 'PNG');
  await press('Copy'); await w.waitForSelector('.toast:has-text("Image copied")');
  if (real) { const n = await f.locator('img').count(); await caretEnd(); await w.keyboard.press('Control+v'); await sleep(900); assert.equal(await f.locator('img').count(), n + 1); await tool('Undo'); await img.click(); await sleep(150); }
  const other = path.join(root, 'wide.svg'); writeFileSync(other, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100"><rect width="400" height="100" fill="#13014e"/></svg>');
  const [chooser] = await Promise.all([w.waitForEvent('filechooser'), press('Replace')]); await chooser.setFiles(other); await w.waitForSelector('dialog .picture img'); await w.click('dialog .primary'); await sleep(250); assert.deepEqual([await at('width'), await at('height'), await at('alt')], ['160', null, 'Company logo']);
  await w.waitForSelector('.toast', { state: 'detached' }); const h = await f.locator('#mceResizeHandlese').boundingBox(); await w.mouse.move(h.x + 3, h.y + 3); await w.mouse.down(); await w.mouse.move(h.x + 83, h.y + 23, { steps: 8 }); await w.mouse.up(); await sleep(200); assert.ok(Math.abs(Number(await at('width')) - 240) < 6, await at('width')); assert.equal(await side('Image width').inputValue(), await at('width'));
  await tool('Undo'); await tool('Undo'); await saved(); assert.match(html(T), /<a href="https:\/\/example\.com\/logo"[^>]*><img/); assert.doesNotMatch(html(T), /class="frame|data-mce|blob:/);
});
await step('sidebar: hint, close, open again', async () => {
  await selectText('Dear'); await sleep(120); await w.waitForSelector('.inspector .note'); await w.click('.inspector [aria-label="Close"]'); await f.locator('td').first().click({ position: { x: 14, y: 12 } }); await sleep(150); assert.equal(await w.locator('.inspector').isVisible(), false);
  await tool('Table'); await w.click('.pop >> text=Table settings'); await side('Table width').waitFor();
});
await step('* placeholders: values, dates, chips', async () => {
  await w.click('.side-foot .btn:has-text("Placeholders")'); const vat = w.locator('.value-row').nth(1); assert.equal(await vat.locator('input').first().inputValue(), 'vat_number');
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
  await w.click('.side-foot .btn:has-text("Placeholders")'); await w.locator('.value-row').nth(1).locator('input').first().fill('tax_id'); await w.click('dialog .primary'); await w.click('dialog.confirm .primary'); await sleep(900);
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
  for (const f of ['oft', 'eml']) { await w.waitForSelector('.toast', { state: 'detached', timeout: 15000 }); await w.click('.folder:has-text("Pack")', { button: 'right' }); await menuPick('Export'); await w.click(`dialog [data-format="${f}"]`); if (f === 'oft') await shot('export'); await w.click('dialog >> text=Keep placeholders'); await w.waitForSelector('.toast:has-text("exported")'); }
  const made = (ext) => readFileSync(path.join(out, readdirSync(out, { recursive: true }).find((n) => n.endsWith(`Feste.${ext}`)))); assert.equal(made('oft').subarray(0, 4).toString('hex'), 'd0cf11e0'); assert.match(made('eml').toString(), /MIME-Version|Content-Type/i);
});
await step('rename, duplicate, drag to folder, delete, undo', async () => {
  await w.click('.folder >> nth=0'); await w.click('.item:has-text("Feste")', { button: 'right' }); await menuPick('Duplicate'); await w.waitForSelector('.doc-title:has-text("Feste copy")');
  await w.click('.doc-title'); await w.fill('dialog input', 'Pasqua'); await w.keyboard.press('Enter'); await w.waitForSelector('.item:has-text("Pasqua")'); assert.ok(existsSync(path.join(L, 'Pack/Sub/Pasqua.emltpl')));
  await w.dragAndDrop('.item:has-text("Pasqua")', '.folder:has-text("Invoices")'); await w.waitForTimeout(500); assert.ok(existsSync(path.join(L, 'Invoices/Pasqua.emltpl')));
  await w.click('.item:has-text("Pasqua")', { button: 'right' }); await menuPick('Move to Trash'); await w.waitForSelector('.toast >> text=Undo'); assert.ok(!existsSync(path.join(L, 'Invoices/Pasqua.emltpl'))); await w.click('.toast >> text=Undo'); await w.waitForSelector('.item:has-text("Pasqua")'); assert.ok(existsSync(path.join(L, 'Invoices/Pasqua.emltpl')));
  await w.click('.folder:has-text("Pack")', { button: 'right' }); await menuPick('Move to Trash'); await w.click('dialog.confirm .primary'); await sleep(500); assert.ok(!existsSync(path.join(L, 'Pack')));
});
await step('save, duplicate and delete on the open template', async () => {
  await w.click('.folder >> nth=0'); await w.click('.item:has-text("Pasqua")'); await w.waitForSelector('.doc-title:has-text("Pasqua")'); await caretEnd(); await w.keyboard.type(' quick'); await w.waitForSelector('.status[data-state="saved"]'); assert.match(html('Invoices/Pasqua.emltpl'), /quick/);
  await w.click('.doc-actions >> text=Duplicate'); await w.waitForSelector('.doc-title:has-text("Pasqua copy")'); assert.match(html('Invoices/Pasqua copy.emltpl'), /quick/); await shot('actions');
  await w.click('.doc-actions >> text=Delete'); await w.waitForSelector('.toast >> text=Undo'); assert.ok(!existsSync(path.join(L, 'Invoices/Pasqua copy.emltpl'))); assert.ok(await w.isVisible('.blank'));
  await w.click('.toast >> text=Undo'); await w.waitForSelector('.doc-title:has-text("Pasqua copy")');
  await w.setViewportSize({ width: 980, height: 640 }); await shot('narrow'); assert.ok(await w.evaluate(() => { return ['.doc-head > .icon-btn', '.top .primary'].every((q) => document.querySelector(q).getBoundingClientRect().right <= innerWidth - 8); })); await w.setViewportSize({ width: 1360, height: 860 });
});
await step('changes in Finder appear', async () => { writeFileSync(path.join(L, 'Outside.emltpl'), 'Subject: Outside\r\nContent-Type: text/html\r\n\r\n<p>hi</p>'); if (!real) await native('changed'); await w.click('.folder >> nth=0'); await w.waitForSelector('.item:has-text("Outside")', { timeout: 4000 }); });
await step('typing around a placeholder at the end of a line', async () => {
  await w.click('.item:has-text("Invoice sent")'); await w.waitForSelector('.doc-title:has-text("Invoice sent")'); await sleep(300); const p = f.locator('p', { hasText: 'due' }).or(f.locator('li', { hasText: 'due' })).last();
  await p.scrollIntoViewIfNeeded(); await sleep(150); const c = await p.locator('.ph').last().boundingBox();
  await w.mouse.click(c.x + c.width + 60, c.y + c.height / 2); await w.keyboard.type(' clicked'); await saved(); assert.match(html(T), /today\+10[^}]*\}\}( |&nbsp;|\u00a0)clicked/);
  for (let i = 0; i < 8; i++) await w.keyboard.press('Backspace'); await saved(); assert.match(html(T), /today\+10[^}]*\}\}<\//);
  await w.evaluate(() => document.querySelectorAll('.item')[0].focus()); await p.click({ position: { x: 6, y: 6 } }); await w.keyboard.press(mod === 'Meta' ? 'Meta+ArrowRight' : 'End'); await w.keyboard.type(" keyed"); await saved(); assert.match(html(T), /today\+10[^}]*\}\}( |&nbsp;|\u00a0)keyed/);
});
await step('new template from an example', async () => {
  await w.click('.folder >> nth=0'); await w.click('.actions >> text=New template'); await w.waitForSelector('.gallery'); assert.equal(await w.locator('.example').count(), 11); await sleep(300); await shot('gallery');
  await w.click('.example:has-text("Newsletter")'); assert.equal(await w.inputValue('.gallery .input'), 'Newsletter'); await w.keyboard.press('ArrowRight'); assert.equal(await w.inputValue('.gallery .input'), 'Event invitation'); await w.keyboard.press('ArrowLeft');
  await w.fill('.gallery .input', 'My news'); await w.click('.example:has-text("Newsletter")'); assert.equal(await w.inputValue('.gallery .input'), 'My news'); await w.click('.gallery .primary');
  await w.waitForSelector('.doc-title:has-text("My news")'); await f.locator('img[alt="Autumn hills"]').waitFor(); await shot('example');
  const file = raw('My news.emltpl'); assert.match(file, /Content-Type: image\/png/i); assert.match(file, /X-Unsent: 1/); assert.match(file, /\{\{company_name\}\}/); assert.match(file, /cid:/);
  assert.equal(await w.inputValue('[aria-label="Subject"]'), 'News from {{company_name}}, {{month}} {{year}}');
  await w.click('.actions >> text=New template'); await w.dblclick('.example:has-text("Quote")'); await w.waitForSelector('.doc-title:has-text("Quote")'); assert.ok(existsSync(path.join(L, 'Quote.emltpl')));
  await w.click('.actions >> text=New template'); await w.waitForSelector('.gallery'); await w.keyboard.press('Escape'); await w.waitForSelector('.gallery', { state: 'detached' }); await w.click('.item:has-text("Invoice sent")'); await w.waitForSelector('.doc-title:has-text("Invoice sent")');
});
await step('own examples: add, start from, remove, restore', async () => {
  const card = (n) => w.locator('.example', { has: w.locator(`b:text-is("${n}")`) }), gallery = async () => { await w.click('.actions >> text=New template'); await w.waitForSelector('.gallery'); }, before = raw(T);
  await gallery(); await w.click('.gallery-head .btn:has-text("Add “Invoice sent”")'); await card('Invoice sent').locator('.yours').waitFor(); await sleep(200); await shot('own-example');
  assert.equal(await w.locator('.example').count(), 12); assert.equal(await w.inputValue('.gallery .input'), 'Invoice sent'); await w.fill('.gallery .input', 'From mine'); await w.click('.gallery .primary');
  await w.waitForSelector('.doc-title:has-text("From mine")'); assert.equal(raw('From mine.emltpl'), before);
  await w.click('.item:has-text("Quote")', { button: 'right' }); await menuPick('Add to examples'); await w.waitForSelector('.toast:has-text("now one of your examples")');
  await gallery(); assert.equal(await w.locator('.yours').count(), 2);
  await card('Invoice sent').hover(); await card('Invoice sent').locator('.icon-btn').click(); await w.click('dialog.confirm .primary'); await card('Invoice sent').waitFor({ state: 'detached' }); assert.equal(raw(T), before); assert.equal(await w.locator('.yours').count(), 1);
  await card('Newsletter').hover(); await card('Newsletter').locator('.icon-btn').click(); await card('Newsletter').waitFor({ state: 'detached' }); await card('Welcome').locator('.pick').click(); await w.keyboard.press('Delete'); await card('Welcome').waitFor({ state: 'detached' });
  await w.keyboard.press('Escape'); await w.waitForSelector('.gallery', { state: 'detached' }); await gallery(); assert.equal(await w.locator('.example').count(), 10); assert.ok(existsSync(path.join(L, 'My news.emltpl')));
  await w.click('.gallery-head .btn:has-text("Restore")'); await card('Welcome').waitFor(); assert.equal(await w.locator('.example').count(), 12); assert.equal(await w.locator('.gallery-head .btn:has-text("Restore")').isVisible(), false);
  await w.keyboard.press('Escape'); await w.click('.item:has-text("Invoice sent")'); await w.waitForSelector('.doc-title:has-text("Invoice sent")');
});
await step('open a file: the original changes only with Save to File', async () => {
  const out = path.join(root, 'Desk'); mkdirSync(out); const file = path.join(out, 'Offer.emltpl'), now = () => readFileSync(file, 'utf8');
  writeFileSync(file, 'Subject: An offer\r\nX-Priority: 1\r\nContent-Type: text/html\r\n\r\n<p>Good morning</p>'); await stub({ files: file, folder: out });
  await w.click('.actions >> text="Open"'); await w.waitForSelector('.doc-title:has-text("Offer")'); await w.waitForSelector('.opened .item[data-active="true"]'); assert.ok(!existsSync(path.join(L, 'Offer.emltpl')));
  assert.equal(await w.isVisible('.doc-actions >> text=Delete'), false); const first = now(); await caretEnd(); await w.keyboard.type(' all'); await w.waitForSelector('.status[data-state="draft"]'); assert.equal(now(), first); await shot('opened');
  await w.click('.item:has-text("Invoice sent")'); await w.waitForSelector('.doc-title:has-text("Invoice sent")'); await w.click('.opened .item'); await w.waitForSelector('.status[data-state="draft"]'); assert.match(await body().innerText(), /Good morning all/);
  await w.click('.doc-actions >> text=Save to File'); await w.waitForSelector('.status[data-state="saved"]'); assert.match(qp(now()), /Good morning all/); assert.match(now(), /X-Priority: 1/);
  await caretEnd(); await w.keyboard.type(' of you'); await w.waitForSelector('.status[data-state="draft"]'); writeFileSync(file, first); utimesSync(file, 1e9, 1e9);
  await native('command', 'save'); await w.waitForSelector('dialog.confirm:has-text("Another app")'); await shot('changed'); await w.click('dialog.confirm >> text=Cancel'); assert.equal(now(), first);
  await native('command', 'save'); await w.click('dialog.confirm .primary'); await w.waitForSelector('.status[data-state="saved"]'); assert.match(qp(now()), /all of you/);
  const kept = now(); await caretEnd(); await w.keyboard.type(' dropped'); await w.click('.doc-actions >> text=Close'); await w.waitForSelector('dialog.confirm:has-text("Save the changes")'); await shot('close'); await w.click('dialog.confirm >> text=Don’t save'); await w.waitForSelector('.opened', { state: 'detached' }); assert.equal(now(), kept); assert.ok(await w.isVisible('.blank'));
});
await step('save to file: imported and new templates', async () => {
  const out = path.join(root, 'Desk'), file = path.join(out, 'Offer.emltpl'), before = readFileSync(file, 'utf8'); await stub({ files: file, folder: out });
  await w.click('.folder >> nth=0'); await w.click('.actions >> text=Import'); await w.waitForSelector('.toast:has-text("1 template imported")'); await w.waitForSelector('.doc-title:has-text("Offer")'); await caretEnd(); await w.keyboard.type(' imported'); await w.waitForSelector('.status[data-state="saved"]');
  assert.match(html('Offer.emltpl'), /imported/); assert.equal(readFileSync(file, 'utf8'), before); await w.click('.doc-actions >> text=Save to File'); await w.waitForSelector('.toast:has-text("Saved to Offer.emltpl")'); assert.equal(readFileSync(file, 'utf8'), raw('Offer.emltpl'));
  await w.click('.item:has-text("Quote")'); await w.waitForSelector('.doc-title:has-text("Quote")'); await w.click('.doc-actions >> text=Save to File'); await w.waitForSelector('.toast:has-text("Saved to Quote.emltpl")'); assert.equal(readFileSync(path.join(out, 'Quote.emltpl'), 'utf8'), raw('Quote.emltpl'));
});
await step('components: search, add, drag, edit the data, and one selection at a time', async () => {
  const part = (n) => w.locator('.part', { has: w.locator(`xpath=span[last()][text()="${n}"]`) }), all = async () => w.evaluate(() => window.hugerte.activeEditor.getBody().querySelectorAll('[data-mce-selected]:is(table,img)').length);
  await w.click('.folder >> nth=0'); await w.click('.actions >> text=New template'); await w.fill('.gallery .input', 'Parts'); await w.keyboard.press('Enter'); await w.waitForSelector('.doc-title:has-text("Parts")');
  await w.click('.toolbar >> text=Components'); await sleep(300); assert.equal(await w.locator('.part').count(), 39); await shot('components'); await w.fill('[aria-label="Search components"]', 'timetable'); assert.equal(await w.locator('.part:visible').count(), 1); await w.fill('[aria-label="Search components"]', '');
  await w.click('[aria-label="Component colour"]'); await sleep(100); await shot('palette');
  await w.click('.pop >> text=Add to my colours'); await w.fill('.pop [aria-label="Colour name"]', 'Client red'); await w.fill('.pop [aria-label="Colour code"]', '#b00020'); await w.keyboard.press('Enter'); await w.click('.pop [aria-label="Change Client red"]'); await w.fill('.pop [aria-label="Colour name"]', 'Client wine'); await w.click('.pop .primary'); await shot('own-colour'); assert.equal(await w.locator('.pop [title="Client wine #b00020"]').count(), 1);
  await w.click('.pop [aria-label="Change Client wine"]'); await w.click('.pop .colour-acts >> text=Remove'); assert.equal(await w.locator('.pop .own').count(), 0); await w.click('.pop [title^="Burgundy"]'); await sleep(100);
  await part('Header').click(); await sleep(150); assert.equal(await f.locator('body > table img').count(), 0); assert.match(await f.locator('body > table').innerText(), /company_name/); await f.locator('body > table p').last().click({ clickCount: 3 }); await w.keyboard.type('Typed by hand'); await sleep(100); assert.match(await f.locator('body > table').innerText(), /Typed by hand/); await f.locator('body > table').evaluate((t) => t.remove()); await w.click('.tabs >> text=Components');
  await part('Picture header').click(); await w.fill('dialog [aria-label="Text"]', 'Example Studio'); await w.click('dialog [aria-label="Colour"]'); await w.click('.pop [title^="Violet"]'); await sleep(100); await shot('band'); await w.click('dialog .primary'); await sleep(200);
  assert.deepEqual(await f.locator('table.etm-band img').evaluateAll((l) => l.map((i) => i.alt)), ['Example Studio', '']); await f.locator('table.etm-band img').first().click(); await sleep(150); await w.click('.inspector >> text=Edit picture header'); await w.fill('dialog [aria-label="Text"]', 'Example Two'); await w.click('dialog .primary'); await sleep(200); assert.equal(await f.locator('table.etm-band').count(), 1); assert.equal(await f.locator('table.etm-band img').first().getAttribute('alt'), 'Example Two');
  await shot('picture-header'); await w.click('.inspector >> text=Turn into text'); await sleep(200); assert.equal(await f.locator('table.etm-band').count(), 0); assert.match(await f.locator('body > table').innerText(), /Example Two/); assert.equal(await f.locator('body > table img').count(), 0);
  await w.click('.tabs >> text=Components'); await f.locator('body > table').evaluate((t) => t.remove());
  await part('Quote').click(); await part('Two pictures').click(); await sleep(150); assert.equal(await f.locator('body > table').count(), 2);
  await part('Calendar').click(); await w.selectOption('dialog [aria-label="Month"]', '2'); await w.fill('dialog [aria-label="Year"]', '2028'); await w.fill('dialog [aria-label="Marked days"]', '28-29'); await w.click('dialog .primary'); await sleep(150);
  assert.equal(await f.locator('table[data-component="calendar"] td[bgcolor="#8e0044"]').count(), 2); assert.match(await f.locator('table[data-component="calendar"]').innerText(), /2028/);
  await part('Gantt').click(); await w.fill('dialog [aria-label="Task"] >> nth=0', 'Study <b>'); await w.keyboard.press('Enter'); await sleep(200); await f.locator('table[data-component="gantt"] td:has-text("Study <b>")').first().click(); await sleep(150);
  assert.equal(await w.locator('.tabs [aria-selected="true"]').innerText(), 'Format'); await w.click('.inspector >> text=Edit gantt'); assert.equal(await w.inputValue('dialog [aria-label="Task"] >> nth=0'), 'Study <b>'); await w.fill('dialog [aria-label="Task"] >> nth=0', 'Survey'); await w.click('dialog .primary'); await sleep(200); assert.equal(await f.locator('table[data-component="gantt"]').count(), 1); await shot('gantt');
  await f.locator('img').first().click(); await sleep(200); assert.equal(await all(), 1); assert.equal(await f.locator('img[data-mce-selected]').count(), 1);
  if (!real) { await w.click('.tabs >> text=Components'); await part('Divider').dragTo(f.locator('body > table').first(), { targetPosition: { x: 40, y: 3 } }); await sleep(200); assert.equal(await f.locator('body > table').first().innerText().then((t) => t.trim()), ''); }
  await saved(); const h = html('Parts.emltpl'); assert.match(h, /Survey/); assert.match(h, /data-component="calendar"/); assert.match(raw('Parts.emltpl'), /cid:/); await w.click('.item:has-text("Invoice sent")'); await w.waitForSelector('.doc-title:has-text("Invoice sent")');
});
await step('settings and dark theme', async () => { await w.click('.side-foot .btn:has-text("Settings")'); await w.selectOption('dialog select >> nth=0', 'dark'); await shot('settings'); await w.keyboard.press('Escape'); await w.click('.item:has-text("Invoice sent")'); await w.waitForTimeout(300); assert.equal(await w.evaluate(() => document.documentElement.dataset.theme), 'dark'); await shot('dark'); await w.click('.brand'); await w.waitForSelector('dialog.about'); await shot('about'); await w.keyboard.press('Escape'); });
await step('* edits made just before closing are kept', async () => {
  await w.click('.item:has-text("Invoice sent")'); await sleep(300); await caretEnd(); await w.keyboard.type(' last words'); await stop(); assert.match(html(T), /last words/);
  await start(); listen(); await ready(); assert.ok(statSync(path.join(User, 'settings.json')).size > 0); await stop();
});
console.log(`\n${passed} passed, ${failed} failed`);
if (problems.length) console.log('Window errors:', [...new Set(problems)].join('\n'));
process.exit(failed || problems.length ? 1 : 0);
