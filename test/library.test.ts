import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Library, safeName } from '../src/main/library';

const dir = () => mkdtempSync(path.join(tmpdir(), 'tm-test-'));
const edit = (body: string, subject = '') => ({ subject, to: '', cc: '', bcc: '', body });

test('create, save, search, rename, duplicate, move', async () => {
  const lib = new Library(dir());
  const f = await lib.createFolder('', 'Invoices');
  const sub = await lib.createFolder(f, 'Reminders');
  assert.equal(sub, 'Invoices/Reminders');
  let p = await lib.create(f, 'Sent: 1/2');
  assert.equal(p, 'Invoices/Sent 1 2.emltpl');
  assert.equal(await lib.create(f, 'Sent: 1/2'), 'Invoices/Sent 1 2 2.emltpl');
  const { mtime } = await lib.open(p);
  await lib.save(p, edit('<p>Gentile cliente</p>', 'Fattura'), mtime);
  await lib.tree();
  assert.deepEqual(lib.search('FATTURA gentile'), [p]);
  assert.deepEqual(lib.search('nothing'), []);
  p = await lib.rename(p, 'sent 1 2');
  assert.equal(p, 'Invoices/sent 1 2.emltpl');
  assert.equal(await lib.duplicate(p), 'Invoices/sent 1 2 copy.emltpl');
  assert.equal(await lib.move(p, sub), 'Invoices/Reminders/sent 1 2.emltpl');
  assert.equal(await lib.move(f, ''), f);
  await assert.rejects(lib.move(f, sub));
  const t = await lib.tree();
  assert.deepEqual(t.folders, ['Invoices', 'Invoices/Reminders']);
  assert.equal(t.templates.length, 3);
});

test('a file changed elsewhere is kept, and the edit goes to a copy', async () => {
  const lib = new Library(dir());
  const p = await lib.create('', 'A');
  const { mtime } = await lib.open(p);
  writeFileSync(lib.abs(p), 'Subject: other\r\nContent-Type: text/html\r\n\r\n<p>other</p>');
  const r = await lib.save(p, edit('<p>mine</p>'), mtime - 5);
  assert.equal(r.path, 'A (my edits).emltpl');
  assert.match(readFileSync(lib.abs(p), 'utf8'), /other/);
});

test('import keeps structure and bytes, skips other files', async () => {
  const src = dir();
  mkdirSync(path.join(src, 'Pack', 'Deep'), { recursive: true });
  const raw = 'Subject: x\nX-Unsent: 1\nContent-Type: text/html\n\n<p>x</p>';
  writeFileSync(path.join(src, 'Pack', 'Deep', 'x.emltpl'), raw);
  writeFileSync(path.join(src, 'Pack', 'notes.txt'), 'n');
  const lib = new Library(dir());
  await lib.tree();
  const r = await lib.importPaths([path.join(src, 'Pack')], '');
  assert.deepEqual(r, { added: ['Pack/Deep/x.emltpl'], skipped: ['notes.txt'] });
  assert.equal(readFileSync(lib.abs(r.added[0]!), 'utf8'), raw);
});

test('renaming a value updates the templates that use it', async () => {
  const lib = new Library(dir());
  const a = await lib.create('', 'A', '<p>{{vat:x}}</p>');
  await lib.create('', 'B', '<p>{{vat_number}}</p>');
  assert.deepEqual(await lib.using('vat'), [a]);
  assert.equal(await lib.renameValue('vat', 'tax'), 1);
  assert.match((await lib.open(a)).doc.body, /\{\{tax:x\}\}/);
});

test('paths stay inside the library and no temporary files remain', async () => {
  const lib = new Library(dir());
  assert.throws(() => lib.abs('../x'));
  await lib.create('', 'A');
  assert.deepEqual(readdirSync(lib.root), ['A.emltpl']);
  assert.equal(safeName('  ..a/b:c. '), 'a b c');
  assert.equal(safeName('CON'), 'CON_');
  assert.ok(existsSync(lib.root));
});
