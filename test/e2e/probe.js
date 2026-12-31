// Runs inside the real Mac window (cargo feature "probe") and writes what it finds into a template named Probe.
(async () => {
  if (window.probing || !document.documentElement.dataset.ready || sessionStorage.done) return;
  window.probing = true;
  const call = (method, ...args) => window.__TAURI_INTERNALS__.invoke('api', { method, args });
  const out = JSON.parse(sessionStorage.out ?? '{}');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const ed = () => window.hugerte.activeEditor;
  const rule = async () => (await fetch('index.html')).headers.get('content-security-policy')?.match(/img-src[^;]*/)?.[0];
  try {
    if (!out.first) {
      out.first = true;
      out.agent = navigator.userAgent; out.rule = await rule(); out.fonts = (await call('fonts')).length;
      out.outside = await fetch('https://example.com').then(() => 'allowed', () => 'blocked');
      try { out.script = (0, eval)('1') && 'allowed'; } catch { out.script = 'blocked'; }
      out.unknown = await call('nope').catch((e) => String(e));
      const p = await call('create', '', 'Remote');
      const { mtime } = await call('open', p);
      await call('save', p, { subject: 'Subject {{today}}', to: '', cc: '', bcc: '', body: '<p>Hi {{name}}</p><img src="https://example.com/x.png">' }, mtime);
      await wait(1500); // the folder watcher adds it to the list
      out.watched = document.querySelectorAll('.item').length;
      document.querySelector('.item').click(); await wait(500);
      ed().selection.setCursorLocation(ed().getBody().firstChild, 0); ed().insertContent('typed '); await wait(1400);
      out.saved = (await call('open', p)).doc.body;
      document.querySelector('[data-view="code"]').click(); await wait(400); out.code = document.querySelector('.cm-content').innerText.slice(0, 200); document.querySelector('[data-view="design"]').click();
      // The click that selects a picture depends on the name of the window, so it is checked here too.
      await wait(300); const doc = ed().getDoc(); ed().focus(); ed().selection.setCursorLocation(ed().getBody().firstChild, 0);
      const pic = doc.querySelector('img'); for (const type of ['mousedown', 'mouseup', 'click']) pic.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: doc.defaultView }));
      await wait(300); out.picked = ed().selection.getNode().nodeName; out.sidebar = document.querySelector('.crumbs')?.textContent;
      document.querySelector('.actions .btn').click(); await wait(1200); out.examples = [...document.querySelectorAll('.example .thumb:not(.none)')].filter((t) => t.shadowRoot.querySelector('div').offsetHeight > 200 && [...t.shadowRoot.querySelectorAll('img')].every((i) => i.naturalWidth)).length; document.querySelector('.gallery').close();
      sessionStorage.out = JSON.stringify(out);
      [...document.querySelectorAll('.notice button')][0].click(); // loads the page again with web pictures allowed
      return;
    }
    await wait(300);
    out.ruleAfter = await rule(); out.openAfter = document.querySelector('.doc-title').textContent; out.noticeAfter = document.querySelectorAll('.notice').length;
  } catch (e) { out.error = String(e); }
  sessionStorage.done = '1';
  const p = await call('create', '', 'Probe'); const { mtime } = await call('open', p);
  await call('save', p, { subject: 'probe', to: '', cc: '', bcc: '', body: JSON.stringify(out) }, mtime);
  ed().insertContent('last words '); window.dispatchEvent(new CustomEvent('native', { detail: ['closing', ''] }));
})();
