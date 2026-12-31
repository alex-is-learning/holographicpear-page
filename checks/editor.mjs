// A browser test of the editor in the site. Run it with checks/editor-on-box.sh.
// It expects clean/ (a copy of the repo) beside it. Each group of checks gets a fresh copy in work/ and its own server.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, '');
const clean = `${here}/clean`, work = `${here}/work`, out = `${here}/out`;
const PORT = 8123, BASE = `http://127.0.0.1:${PORT}`, KEY = 'local-key-of-this-computer';
const ONLY = (process.env.ONLY || '').split('').filter(Boolean);
fs.mkdirSync(out, { recursive: true });

const results = [], pageErrors = [];
let server = null, context = null, group = '';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const read = (dir, f) => fs.readFileSync(`${dir}/${f}`, 'utf8');
const record = (name, pass, expected, actual) => {
  results.push({ name, pass: !!pass, expected, actual });
  console.log(`${pass ? 'pass' : 'FAIL'}  ${name}`);
};
const same = (name, actual, expected) => record(name, actual === expected, expected, actual);

function firstDiff(a, b) {
  const x = a.split('\n'), y = b.split('\n');
  for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) return { line: i + 1, expected: x[i] ?? null, actual: y[i] ?? null };
  return null;
}
const sameText = (name, actual, expected) => record(name, actual === expected, 'the same text, character for character',
  actual === expected ? 'the same text' : { firstDifference: firstDiff(expected, actual), wholeActual: actual });
const udiff = (a, b) => spawnSync('diff', ['-u', a, b], { encoding: 'utf8' }).stdout;
const py = script => {
  const r = spawnSync('python3', [script], { cwd: work, encoding: 'utf8' });
  return { code: r.status, out: (r.stdout + r.stderr).trim() };
};
const buildAndCheck = name => {
  for (const s of ['tools/build.py', 'tools/check_quotes.py']) {
    const r = py(s);
    record(`${name}: ${s} exits 0`, r.code === 0, 0, r);
  }
};

async function startServer() {
  execFileSync('rsync', ['-a', '--delete', `${clean}/`, `${work}/`]);
  server = spawn('python3', ['tools/serve.py', String(PORT)], { cwd: work, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, EDIT_KEY: KEY } });
  let log = '';
  server.stdout.on('data', d => { log += d; });
  server.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 300; i++) {
    if (server.exitCode !== null) throw new Error('the server stopped: ' + log);
    if (log.includes(`Open ${BASE}`)) {
      await sleep(400);
      if (server.exitCode !== null) throw new Error('the server stopped: ' + log);
      return;
    }
    await sleep(100);
  }
  throw new Error('the server gave no address: ' + log);
}
async function stopServer() {
  if (!server || server.exitCode !== null) return;
  const gone = new Promise(r => server.once('exit', r));
  server.kill();
  await gone;
}
process.on('exit', () => { if (server && server.exitCode === null) server.kill(); });

const browser = await puppeteer.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox'] });

async function newPage({ width = 1409, height = 749, expectHttp = false, expect500 = false } = {}) {
  const page = await context.newPage();
  await page.setViewport({ width, height, deviceScaleFactor: 1 });
  page.setDefaultTimeout(15000);
  page.dialogs = [];
  page.requests = [];
  const g = group;
  page.on('dialog', d => { page.dialogs.push(d.type()); d.accept(); });
  page.posts = [];
  page.on('request', r => { page.requests.push(r.url()); if (r.method() === 'POST') page.posts.push(r.url()); });
  page.on('pageerror', e => pageErrors.push({ group: g, url: page.url(), error: String(e) }));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    if (expect500 && /Failed to load resource.*status of 500/.test(m.text())) return;
    if (expectHttp && /Failed to load resource.*status of (400|401|409|422)/.test(m.text())) return;
    pageErrors.push({ group: g, url: page.url(), error: m.text(), at: m.location()?.url });
  });
  return page;
}

async function withKey(opts) {
  const page = await newPage(opts);
  await page.goto(`${BASE}/#key=${KEY}`, { waitUntil: 'load' });
  await page.waitForFunction(() => localStorage.getItem('editKey'), { timeout: 5000, polling: 100 });
  await page.waitForSelector('.ed-on');
  return page;
}
async function openEditor(page, name) {
  await page.goto(`${BASE}/${name}.html`, { waitUntil: 'load' });
  await page.waitForSelector('.ed-on');
  await page.click('a.edit');
  await page.waitForSelector('.ed-save');
  await page.waitForFunction(() => window.__editor);
}
const serialise = page => page.evaluate(() => window.__editor.serialise());
const shot = (page, name) => page.screenshot({ path: `${out}/${name}`, captureBeyondViewport: false });

// The element that `find` returns in the page, or an error that names what is missing.
async function element(page, find, what, ...args) {
  const h = await page.evaluateHandle(find, ...args);
  const e = h.asElement();
  if (!e) throw new Error('not on the page: ' + what);
  return e;
}
const textPara = (page, start) => element(page, s => [...document.querySelectorAll('.ed-blocks > .blk[data-kind=text] > .ed-body > p')].find(p => p.textContent.startsWith(s)), 'paragraph ' + start, start);

// Put the caret at 'end', or select [from, to) of the first text node that holds `needle`.
const caretEnd = el => el.evaluate(n => {
  n.scrollIntoView({ block: 'center' });
  n.focus();
  (n.closest('[contenteditable]') || n).focus();
  const r = document.createRange();
  r.selectNodeContents(n);
  r.collapse(false);
  getSelection().removeAllRanges();
  getSelection().addRange(r);
});
const selectIn = (el, needle, from = 0, to = needle.length) => el.evaluate((n, needle, from, to) => {
  n.scrollIntoView({ block: 'center' });
  (n.closest('[contenteditable]') || n).focus?.();
  const w = document.createTreeWalker(n, NodeFilter.SHOW_TEXT);
  let t;
  while ((t = w.nextNode())) {
    const k = t.nodeValue.indexOf(needle);
    if (k < 0) continue;
    const r = document.createRange();
    r.setStart(t, k + from);
    r.setEnd(t, k + to);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
    return;
  }
  throw new Error('no text node holds ' + needle);
}, needle, from, to);

// Click a control of a block as a person does: move the mouse to the block, then click the button that shows.
async function control(page, blk, act) {
  await blk.evaluate(b => b.scrollIntoView({ block: 'center' }));
  await blk.hover();
  const b = await blk.$(`:scope > .ed-ctl [data-act=${act}]`);
  const hit = await b.evaluate(x => {
    const r = x.getBoundingClientRect(), t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return t === x ? null : (t ? t.tagName + '.' + t.className : 'nothing');
  });
  if (hit) throw new Error(`the "${act}" button cannot be clicked: ${hit} is on top of it`);
  await b.click();
}
const blocks = (page, kind) => page.$$(`.ed-blocks > .blk[data-kind=${kind}]`);
const button = (page, scope, text) => element(page, (s, t) => [...document.querySelectorAll(s)].find(b => b.textContent === t), `button "${text}"`, scope, text);

async function saveAndReload(page, pictureName) {
  await page.click('.ed-save');
  await page.waitForFunction(() => /^Saved|Not saved/.test(document.querySelector('.ed-status')?.textContent || '') || !document.querySelector('.ed-faults')?.hidden);
  const status = await page.evaluate(() => ({ status: document.querySelector('.ed-status')?.textContent, faults: document.querySelector('.ed-faults')?.textContent }));
  if (pictureName) await shot(page, pictureName);
  if (!/^Saved/.test(status.status)) throw new Error('the save was refused: ' + JSON.stringify(status));
  await page.waitForFunction(() => !document.body.classList.contains('editing') && document.readyState === 'complete'
    && /^local-/.test(document.querySelector('meta[name=commit]')?.content || ''), { timeout: 30000 });
  return page.evaluate(() => document.querySelector('meta[name=commit]').content);
}

async function run(letter, fn) {
  if (ONLY.length && !ONLY.includes(letter)) return;
  group = letter;
  try {
    await startServer();
    context = await browser.createBrowserContext();
    await fn();
  } catch (e) {
    record(`${letter}: the group ran to its end`, false, 'no error in the test run', String(e.stack || e));
  } finally {
    if (context) await context.close().catch(() => {});
    context = null;
    await stopServer();
  }
}

// ---------- A, B

await run('A', async () => {
  const page = await newPage();
  await page.goto(`${BASE}/feldenkrais.html`, { waitUntil: 'networkidle0' });
  const asked = page.requests.filter(u => /edit\.(js|css)/.test(u));
  record('A: no request for edit.js or edit.css', !asked.length, [], asked);
  const href = await page.$eval('a.edit', a => a.href);
  record('A: the pencil is a link to the file on GitHub', href.endsWith('/edit/main/articles/feldenkrais.md'), '…/edit/main/articles/feldenkrais.md', href);
  same('A: no .ed-on in the side list', await page.$$eval('.ed-on', e => e.length), 0);
});

await run('B', async () => {
  const page = await withKey();
  const s = await page.evaluate(() => ({ hash: location.hash, key: localStorage.getItem('editKey'), on: !!document.querySelector('.side .ed-on') }));
  same('B: the key leaves the address', s.hash, '');
  same('B: localStorage.editKey is set', s.key, KEY);
  record('B: .ed-on is in the side list', s.on, true, s.on);
  await openEditor(page, 'feldenkrais');
  const p = await page.$$eval('.blk[data-kind=passage]', b => ({ passages: b.length, editable: b.filter(x => [...x.querySelectorAll('.ed-body, .ed-body *')].some(n => n.isContentEditable)).length }));
  record('B: the editor shows and no passage is editable', p.passages > 0 && !p.editable, { editable: 0 }, p);
});

await run('B', async () => {
  const page = await newPage({ expectHttp: true });
  const answered = page.waitForResponse(r => r.url().includes('/api/edit'), { timeout: 5000 }).then(r => r.status(), () => 'no request');
  await page.goto(`${BASE}/#key=${'w'.repeat(26)}`, { waitUntil: 'load' });
  const status = await answered;
  await sleep(700);
  const s = await page.evaluate(() => ({ key: localStorage.getItem('editKey'), on: !!document.querySelector('.ed-on') }));
  record('B: a wrong key in the address is not stored', s.key === null && !s.on, { key: null, on: false }, { ...s, checkStatus: status });
});

// ---------- C

await run('C', async () => {
  const page = await withKey();
  const files = ['home.md', ...fs.readdirSync(`${work}/articles`).filter(f => f.endsWith('.md')).sort().map(f => 'articles/' + f)];
  same('C: the count of page files', files.length, 21);
  for (const f of files) {
    try {
      await openEditor(page, f === 'home.md' ? 'index' : f.slice(9, -3));
      sameText(`C: round trip ${f}`, await serialise(page), read(work, f));
      const raw = await page.$$eval('.blk[data-mode=raw]', b => b.map(x => x.querySelector('textarea').value));
      record(`C: no raw blocks in ${f}`, !raw.length, 0, raw.length ? { count: raw.length, blocks: raw } : 0);
    } catch (e) {
      record(`C: round trip ${f}`, false, 'the editor opens', String(e.message));
    }
  }
});

// ---------- the two new refusals

await run('S', async () => {
  const page = await withKey();
  await openEditor(page, 'index');
  await page.click('.ed-save');
  await sleep(700);
  const status = await page.$eval('.ed-status', e => e.textContent);
  record('S: Save with no change says "Nothing changed." and sends nothing', status === 'Nothing changed.' && !page.posts.length, { status: 'Nothing changed.', posts: 0 }, { status, posts: page.posts.length });
  const before = await serialise(page);
  await selectIn(await textPara(page, 'Keep cycling'), 'interior');
  await page.click('.ed-l');
  await page.waitForSelector('.ed-link:not([hidden]) input');
  await page.keyboard.type('javascript:alert(1)');
  await page.keyboard.press('Enter');
  await sleep(200);
  const said = await page.evaluate(() => [document.querySelector('.ed-status').textContent, document.querySelectorAll('main a[href^="javascript:"]').length]);
  const after = await serialise(page);
  record('S: the link box refuses a javascript: address', after === before && !said[1] && said[0] === 'This address cannot be a link.', 'no change, status "This address cannot be a link."', { status: said[0], links: said[1], diff: firstDiff(before, after) });
});

// ---------- D

await run('D', async () => {
  const page = await withKey();
  await openEditor(page, 'index');
  await shot(page, 'desk-home-editor.png');
  const before = read(clean, 'home.md');
  const second = (await page.$$('.ed-blocks > .blk[data-kind=text] > .ed-body > p'))[1];
  const secondText = await second.evaluate(p => p.textContent);
  await caretEnd(second);
  await page.keyboard.type(' Test words.');
  await caretEnd(await element(page, () => [...document.querySelectorAll('.blk[data-kind=heading] h2')].find(h => h.textContent === 'The attitude'), 'heading The attitude'));
  await page.keyboard.type(' now');
  const line = before.split('\n').find(l => l.startsWith(secondText.slice(0, 30)));
  const want = before.replace(line, line + ' Test words.').replace('## The attitude\n', '## The attitude now\n');
  await saveAndReload(page, 'desk-saved.png');
  const got = read(work, 'home.md');
  record('D: the saved file differs in exactly the two edited lines', got === want, udiff(`${clean}/home.md`, `${clean}/home.md`) || `${line} Test words. / ## The attitude now`, udiff(`${clean}/home.md`, `${work}/home.md`));
});

// ---------- E

await run('E', async () => {
  const page = await withKey();
  await openEditor(page, 'index');
  const before = read(work, 'home.md');
  const para = await textPara(page, 'Keep cycling');
  await selectIn(para, 'foundation');
  await page.click('.ed-b');
  await selectIn(para, 'playground');
  await page.click('.ed-i');
  await selectIn(para, 'interior');
  await page.click('.ed-l');
  await page.waitForSelector('.ed-link:not([hidden]) input');
  await page.keyboard.type('metta');
  await page.keyboard.press('Enter');
  const want = before.replace('foundation and', '**foundation** and').replace('playground', '*playground*').replace('your interior', 'your [interior](metta)');
  sameText('E: bold, italic and link in serialise(), and no other change', await serialise(page), want);
  await saveAndReload(page);
  sameText('E: the saved file', read(work, 'home.md'), want);
  const link = await page.$$eval('main a', a => a.filter(x => x.textContent === 'interior').map(x => x.getAttribute('href')));
  same('E: the built page links the word to the article', link.join(), 'metta.html');
  buildAndCheck('E');
});

// ---------- F

await run('F', async () => {
  const page = await withKey();
  await openEditor(page, 'index');
  const before = read(work, 'home.md');
  const first = '1. Do Feldenkrais for a month until you have sufficient sensitivity,';
  await caretEnd(await element(page, () => document.querySelector('.blk[data-kind=list] ol > li:first-child > p:first-child') || document.querySelector('.blk[data-kind=list] ol > li:first-child'), 'numbered list'));
  await page.keyboard.type(' Test.');
  const want = before.replace(first, first + ' Test.');
  sameText('F: numbered list, only the first line of item 1 changes', await serialise(page), want);
  const last = '- The purpose is to become as sensitive to your body as possible.';
  await caretEnd(await element(page, () => { const li = document.querySelector('.blk[data-kind=list] ul > li:last-child'); return li && (li.querySelector('p:last-of-type') || li); }, 'bullet list'));
  await page.keyboard.press('Enter');
  await page.keyboard.type('New point');
  sameText('F: bullet list, Enter adds one line "- New point"', await serialise(page), want.replace(last, last + '\n- New point'));
});

// ---------- G

await run('G', async () => {
  const page = await withKey();
  const before = read(clean, 'home.md');
  const line = before.split('\n').find(l => l.startsWith('Keep cycling'));
  for (const [label, needle, from] of [['caret after a space', 'now you have', 0], ['caret before a space', ' now you have', 0]]) {
    await openEditor(page, 'index');
    const para = await textPara(page, 'Keep cycling');
    const count = await page.$$eval('.ed-blocks > .blk', b => b.length);
    await selectIn(para, needle, from, from);
    await page.keyboard.press('Enter');
    const k = line.indexOf(needle);
    same(`G: ${label}: Enter gives one more block`, await page.$$eval('.ed-blocks > .blk', b => b.length), count + 1);
    sameText(`G: ${label}: two paragraphs with one blank line`, await serialise(page), before.replace(line, line.slice(0, k).trimEnd() + '\n\n' + line.slice(k).trimStart()));
    await page.keyboard.press('Backspace');
    sameText(`G: ${label}: Backspace gives the original text again`, await serialise(page), before);
  }
});

// ---------- H

await run('H', async () => {
  const page = await withKey();
  await openEditor(page, 'feldenkrais');
  await (await blocks(page, 'passage'))[0].hover();
  await shot(page, 'desk-feldenkrais-editor.png');
  const before = read(work, 'articles/feldenkrais.md');
  const quotes = t => t.trim().split(/\n\n+/).filter(b => b.startsWith('>'));
  const [q1, q2, q3] = quotes(before);
  await control(page, (await blocks(page, 'passage'))[0], 'down');
  const moved = await serialise(page);
  sameText('H: "down" swaps the first two quote blocks and changes nothing else', moved, before.replace(q1, '\u0000').replace(q2, () => q1).replace('\u0000', () => q2));
  await control(page, (await blocks(page, 'passage'))[2], 'del');
  const deleted = await serialise(page);
  record('H: "del" removes the passage', !deleted.includes(q3) && quotes(deleted).length === quotes(moved).length - 1,
    { quoteBlocks: quotes(moved).length - 1, gone: q3 }, { quoteBlocks: quotes(deleted).length, stillThere: deleted.includes(q3) });
  await (await button(page, '.ed-status a', 'Put it back')).click();
  sameText('H: "Put it back" gives the text before the delete', await serialise(page), moved);
  const swapped = before.replace(q1, '\u0000').replace(q2, () => q1).replace('\u0000', () => q2);
  await saveAndReload(page);
  buildAndCheck('Y');
  sameText('Y: after move, delete, put back and save, only the two quote blocks are swapped', read(work, 'articles/feldenkrais.md'), swapped);
});

// ---------- I

await run('I', async () => {
  const page = await withKey();
  const figures = () => (read(work, 'site/sleep.html').match(/<figure class="passage"/g) || []).length;
  const n0 = figures();
  await openEditor(page, 'sleep');
  const passagesBefore = (await blocks(page, 'passage')).length;
  await control(page, (await blocks(page, 'heading'))[0], 'add');
  await (await button(page, '.ed-blocks > .ed-add button', 'Passage from a post')).click();
  await page.waitForSelector('.ed-pick input');
  await page.waitForFunction(() => window.POSTS && document.querySelector('.ed-post'));
  await page.click('.ed-pick input');
  await page.keyboard.type('sleep');
  await shot(page, 'desk-picker.png');
  const cards = await page.$$('.ed-post');
  await (await cards[0].$('.ed-postfoot button')).click();
  await page.waitForFunction(() => document.querySelector('.ed-post .ed-postfoot button').textContent !== 'Add this post');
  const said = await cards[0].$eval('.ed-postfoot button', b => b.textContent);
  same('I: "Add this post" on the first card', said, 'Added');
  const afterHeading = await page.evaluate(() => document.querySelector('.ed-blocks > .blk[data-kind=heading]').nextElementSibling?.dataset.kind);
  same('I: the new passage is after the heading', afterHeading, 'passage');
  same('I: one more passage block', (await blocks(page, 'passage')).length, passagesBefore + 1);

  const words = await cards[1].evaluate(card => {
    const w = document.createTreeWalker(card.querySelector('.ed-posttext'), NodeFilter.SHOW_TEXT);
    let t;
    while ((t = w.nextNode())) {
      const m = [...t.nodeValue.matchAll(/[^ \n]+/g)];
      if (m.length < 8) continue;
      card.scrollIntoView({ block: 'nearest' });
      const r = document.createRange();
      r.setStart(t, m[1].index);
      r.setEnd(t, m[7].index + m[7][0].length);
      getSelection().removeAllRanges();
      getSelection().addRange(r);
      card.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
      return getSelection().toString();
    }
    return null;
  });
  if (!words) throw new Error('the second card has no text node of 8 words');
  await sleep(100);
  const btn = await cards[1].$('.ed-postfoot button');
  same('I: with words selected the button reads "Add the selected words"', await btn.evaluate(b => b.textContent), 'Add the selected words');
  await btn.click();
  await page.waitForFunction(() => !/^Add (this post|the selected words)$/.test(document.querySelectorAll('.ed-post .ed-postfoot button')[1].textContent));
  same('I: the second card says Added', await btn.evaluate(b => b.textContent), 'Added');
  const second = await page.evaluate(() => {
    const k = document.querySelector('.ed-blocks > .blk[data-kind=heading]').nextElementSibling.nextElementSibling;
    const q = k.querySelector('blockquote').cloneNode(true);
    q.querySelector('a.src')?.remove();
    return { kind: k.dataset.kind, text: q.textContent };
  });
  const sq = s => s.replace(/\s+/g, '');
  record('I: the second new passage holds only the selected words', second.kind === 'passage' && sq(second.text) === sq(words), words, second);
  await page.click('.ed-pickhead button');
  await saveAndReload(page);
  buildAndCheck('I');
  same('I: the built page has 2 more figure.passage', figures(), n0 + 2);
});

// ---------- J

await run('J', async () => {
  const page = await withKey();
  await page.click('a.ed-new');
  await page.waitForSelector('.ed-save');
  await page.keyboard.type('Editor test');
  await page.select('.ed-meta select', 'clearing');
  await page.click('.ed-meta input', { count: 3 });
  await page.keyboard.type('9');
  await page.click('.blk[data-kind=gap] .gap');
  await page.keyboard.type('My own line.');
  await shot(page, 'desk-new-article.png');
  await saveAndReload(page);
  const f = `${work}/articles/editor-test.md`;
  record('J: articles/editor-test.md exists', fs.existsSync(f), true, fs.existsSync(f));
  const t = fs.readFileSync(f, 'utf8');
  const top = (t.match(/^---\n([\s\S]*?)\n---\n/) || [])[1] || '';
  record('J: the top block', ['title: Editor test', 'group: clearing', 'order: 9'].every(l => top.split('\n').includes(l)), 'title: Editor test, group: clearing, order: 9', top);
  record('J: the line is under "## What it is"', /## What it is\n\nMy own line\.\n\n## How to do it/.test(t), '## What it is\n\nMy own line.\n\n## How to do it', t);
  same('J: the browser arrives at the new page', await page.evaluate(() => location.pathname), '/editor-test.html');
  const names = await page.$$eval('.side .item', a => a.map(x => x.textContent));
  record('J: the side list shows "Editor test"', names.includes('Editor test'), 'Editor test', names);
  buildAndCheck('J');
});

// ---------- K

await run('K', async () => {
  const page = await withKey({ expectHttp: true });
  const call = (method, query, key, body) => page.evaluate(async (method, query, key, body) => {
    const r = await fetch('/api/edit' + query, { method, headers: key ? { 'X-Edit-Key': key } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, body: await r.json() };
  }, method, query, key, body);
  const status = (name, r, code) => record(name, r.status === code, code, { status: r.status, error: r.body.error, faults: r.body.faults });
  status('K: wrong key gives 401', await call('GET', '?path=articles/sleep.md', 'x'.repeat(26)), 401);
  status('K: no key header gives 401', await call('GET', '?path=articles/sleep.md', null), 401);
  status('K: GET ../vercel.json gives 400', await call('GET', '?path=../vercel.json', KEY), 400);
  status('K: GET tools/build.py gives 400', await call('GET', '?path=tools/build.py', KEY), 400);
  const got = await call('GET', '?path=articles/sleep.md', KEY);
  const text = read(work, 'articles/sleep.md');
  const bad = text.replace('massive force multiplier', 'huge force multiplier');
  if (bad === text) throw new Error('the test did not find the words to change');
  const r = await call('POST', '', KEY, { action: 'save', path: 'articles/sleep.md', sha: got.body.sha, content: bad });
  status('K: a changed quote gives 422', r, 422);
  record('K: the 422 answer has a fault text', r.body.faults?.length > 0, 'a fault text', r.body.faults);
  record('K: the file is unchanged after 422', read(work, 'articles/sleep.md') === text, 'unchanged', firstDiff(text, read(work, 'articles/sleep.md')));
  status('K: a stale sha gives 409', await call('POST', '', KEY, { action: 'save', path: 'articles/sleep.md', sha: '0'.repeat(40), content: text + '\nA line.\n' }), 409);
  record('K: the file is unchanged after 409', read(work, 'articles/sleep.md') === text, 'unchanged', firstDiff(text, read(work, 'articles/sleep.md')));
});

// ---------- L

await run('L', async () => {
  const page = await withKey();
  await openEditor(page, 'index');
  const para = await textPara(page, 'Keep cycling');
  const original = await para.evaluate(p => p.textContent);
  await caretEnd(para);
  await page.keyboard.type(' Not kept.');
  await Promise.all([page.waitForNavigation({ waitUntil: 'load' }), page.click('.ed-cancel')]);
  record('L: Cancel asks before it drops the change', page.dialogs.includes('beforeunload'), 'a beforeunload dialog', page.dialogs);
  const s = await page.evaluate(() => ({ editing: document.body.classList.contains('editing'), text: document.querySelector('main').textContent }));
  record('L: the page loads again with the original text', !s.editing && s.text.includes(original) && !s.text.includes('Not kept.'), 'the original page', { editing: s.editing, hasChange: s.text.includes('Not kept.') });
  sameText('L: the file is unchanged', read(work, 'home.md'), read(clean, 'home.md'));
});

// ---------- M

await run('M', async () => {
  const page = await withKey({ width: 390, height: 844 });
  await openEditor(page, 'feldenkrais');
  const over = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  same('M: no sideways overflow on a phone', await over(), 0);
  const r = await page.$eval('.ed-save', b => { const r = b.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; });
  record('M: the Save button is in the viewport', r.left >= 0 && r.top >= 0 && r.right <= 390 && r.bottom <= 844, 'inside 390×844', r);
  await shot(page, 'phone-feldenkrais-editor.png');
});

// ---------- T to Z: faults that a review found

// Hold each save for 1.5 s, so that the save is still in progress while the test types.
async function slowSave(page) {
  await page.setRequestInterception(true);
  page.on('request', r => {
    if (r.method() === 'POST' && r.url().includes('/api/edit')) setTimeout(() => r.continue(), 1500);
    else r.continue();
  });
}

await run('T', async () => {
  for (const way of ['click Save, then click in the text', 'Ctrl+S with the caret in the text']) {
    execFileSync('cp', [`${clean}/home.md`, `${work}/home.md`]);
    py('tools/build.py');
    const page = await withKey();
    await slowSave(page);
    await openEditor(page, 'index');
    const para = await textPara(page, 'Keep cycling');
    await caretEnd(para);
    await page.keyboard.type(' Before save.');
    const want = await serialise(page);
    if (way.startsWith('click')) {
      await page.click('.ed-save');
      await para.click();
      await page.keyboard.press('End');
    } else {
      await page.keyboard.down('Control');
      await page.keyboard.press('s');
      await page.keyboard.up('Control');
    }
    await page.keyboard.type('ZZZ');
    const during = await page.evaluate(() => ({ md: window.__editor.serialise(), saving: document.querySelector('.ed-status').textContent }));
    record(`T: ${way}: the save is still in progress when the test has typed`, during.saving.startsWith('Saving'), 'Saving…', during.saving);
    record(`T: ${way}: ZZZ is not in serialise()`, !during.md.includes('ZZZ'), 'no ZZZ', firstDiff(want, during.md) || 'no ZZZ');
    await page.waitForFunction(() => !document.body.classList.contains('editing') && /^local-/.test(document.querySelector('meta[name=commit]')?.content || ''), { timeout: 30000 });
    sameText(`T: ${way}: the saved file has the change from before Save and no ZZZ`, read(work, 'home.md'), want);
    await page.close();
  }
});

const firstStep = '.blk[data-kind=list] ol > li:first-child';

await run('U', async () => {
  const page = await withKey();
  await openEditor(page, 'index');
  const before = read(work, 'home.md');
  const old = '[Feldenkrais](feldenkrais)';
  const open = async () => {
    const a = await element(page, s => [...document.querySelectorAll(s + ' a')].find(x => x.textContent === 'Feldenkrais'), 'link Feldenkrais', firstStep);
    await selectIn(a, 'Feldenkrais', 4, 4);
    await page.click('.ed-l');
    await page.waitForSelector('.ed-link:not([hidden]) input');
    const value = await page.$eval('.ed-link input', i => i.value);
    await page.click('.ed-link input', { count: 3 });
    return value;
  };
  same('U: the link box shows the address of the link', await open(), 'feldenkrais');
  await page.keyboard.type('jhana');
  await page.keyboard.press('Enter');
  const changed = await serialise(page);
  sameText('U: a new address gives [Feldenkrais](jhana) and no other change', changed, before.replace(old, '[Feldenkrais](jhana)'));
  record('U: no link inside a link text', !/\[[^\]\n]*\[/.test(changed), 'no "[" inside a link text', changed.split('\n').filter(l => /\[[^\]\n]*\[/.test(l)));
  await open();
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  sameText('U: an empty box removes the link and makes no other change', await serialise(page), before.replace(old, 'Feldenkrais'));
});

const setHtml = (el, html) => el.evaluate((n, html) => { n.innerHTML = html; }, html);
const lineOf = (text, start) => text.split('\n').find(l => l.startsWith(start));

await run('V', async () => {
  const page = await withKey();
  const before = read(work, 'home.md');
  const a = lineOf(before, 'Keep cycling'), b = lineOf(before, 'Like normal');
  await openEditor(page, 'index');
  await setHtml(await textPara(page, 'Keep cycling'), 'one <strong>gamma</strong><strong>alpha</strong> two');
  sameText('V: two bold parts side by side give **gammaalpha**', await serialise(page), before.replace(a, 'one **gammaalpha** two'));
  await openEditor(page, 'index');
  const first = await textPara(page, 'Keep cycling'), second = await textPara(page, 'Like normal');
  await setHtml(first, 'one <strong>gamma</strong>');
  await setHtml(second, '<strong>alpha</strong> two');
  await second.evaluate(n => {
    n.scrollIntoView({ block: 'center' });
    n.focus();
    const r = document.createRange();
    r.selectNodeContents(n);
    r.collapse(true);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  await page.keyboard.press('Backspace');
  sameText('V: a join with Backspace gives **gammaalpha**', await serialise(page), before.replace(a + '\n\n' + b, 'one **gammaalpha** two'));
});

await run('W', async () => {
  const page = await withKey();
  await openEditor(page, 'index');
  await setHtml(await textPara(page, 'Keep cycling'), '<em>found</em>ation and <em>play</em>ground, <strong>bold</strong>ly');
  const sent = await serialise(page);
  await saveAndReload(page);
  buildAndCheck('W');
  const built = read(work, 'site/index.html');
  const found = built.split('\n').filter(l => /found|play.*ground|bold.*ly/.test(l));
  record('W: the built page has real tags inside the words', built.includes('<em>found</em>ation and <em>play</em>ground') && built.includes('<strong>bold</strong>ly'),
    '<em>found</em>ation and <em>play</em>ground, <strong>bold</strong>ly', { builtLines: found, markdown: lineOf(read(work, 'home.md'), '*found') ?? firstDiff(read(clean, 'home.md'), sent) });
  await openEditor(page, 'index');
  const raw = await page.$$eval('.blk[data-mode=raw]', x => x.map(b => b.querySelector('textarea').value));
  record('W: the paragraph opens again in place, not as raw Markdown', !raw.length, [], raw);
  sameText('W: serialise() equals the saved file', await serialise(page), read(work, 'home.md'));
});

await run('X', async () => {
  const page = await withKey();
  await openEditor(page, 'index');
  const title = 'Pay $$ and $& now';
  await caretEnd(await page.$('main > h1'));
  await page.$eval('main > h1', h => getSelection().selectAllChildren(h));
  await page.keyboard.type(title);
  await saveAndReload(page);
  sameText('X: a title with $ is saved as typed, with no other change', read(work, 'home.md'), read(clean, 'home.md').replace(/^title: .*$/m, () => 'title: ' + title));
});

await run('Z', async () => {
  const page = await withKey({ width: 390, height: 844 });
  await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, hasTouch: true });
  await openEditor(page, 'feldenkrais');
  const blk = (await blocks(page, 'passage'))[0];
  await blk.evaluate(b => b.scrollIntoView({ block: 'center' }));
  const box = await blk.boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await sleep(300);
  const s = await blk.evaluate(b => ({
    display: getComputedStyle(b.querySelector(':scope > .ed-ctl')).display,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    buttons: [...b.querySelectorAll(':scope > .ed-ctl button')].map(x => {
      const r = x.getBoundingClientRect(), top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return { act: x.dataset.act, left: r.left, top: r.top, right: r.right, bottom: r.bottom, onTop: top === x };
    }),
  }));
  same('Z: a tap on a passage shows its buttons (display: flex)', s.display, 'flex');
  record('Z: all four buttons are inside the viewport', s.buttons.length === 4 && s.buttons.every(r => r.right > r.left && r.left >= 0 && r.top >= 0 && r.right <= 390 && r.bottom <= 844), 'four buttons inside 390×844', s.buttons);
  record('Z: nothing is on top of the buttons', s.buttons.every(r => r.onTop), true, s.buttons.map(r => [r.act, r.onTop]));
  same('Z: no sideways overflow with the buttons shown', s.overflow, 0);
  await shot(page, 'phone-feldenkrais-buttons.png');
});

await run('R', async () => {
  const page = await withKey();
  await openEditor(page, 'index');
  const before = read(work, 'home.md');
  await caretEnd(await textPara(page, 'The path'));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.type('Q');
  sameText('R: ArrowDown at the end of paragraph 1 moves to the start of paragraph 2', await serialise(page), before.replace('\n\nSo it would', '\n\nQSo it would'));
});

// ---------- N, O, P, Y, Q: faults that a second review found

const quoteLines = t => (t.match(/^> — /gm) || []).length;
const quoteBlocks = t => t.trim().split(/\n\n+/).filter(b => b.startsWith('>'));
const blockList = page => page.$$eval('.ed-blocks > .blk', b => b.map(x => x.dataset.kind + (x.dataset.mode === 'raw' ? ' (raw)' : '')));
const reloaded = page => page.waitForFunction(() => !document.body.classList.contains('editing') && document.readyState === 'complete'
  && /^local-/.test(document.querySelector('meta[name=commit]')?.content || ''), { timeout: 30000 });
const retype = async (page, el, text) => {
  await caretEnd(el);
  await el.evaluate(h => getSelection().selectAllChildren(h));
  await page.keyboard.type(text);
};

await run('N', async () => {
  const page = await withKey();
  let answered = false, asked = false;
  await page.setRequestInterception(true);
  page.on('request', r => {
    if (r.method() === 'POST' && /"action":\s*"quote"/.test(r.postData() || '')) { asked = true; setTimeout(() => { answered = true; r.continue(); }, 1500); } else r.continue();
  });
  await openEditor(page, 'sleep');
  const n0 = quoteLines(read(work, 'articles/sleep.md'));
  await (await button(page, 'main > .ed-add button', 'Passage from a post')).click();
  await page.waitForFunction(() => window.POSTS && document.querySelector('.ed-post'));
  await page.click('.ed-pick input');
  await page.keyboard.type('sleep');
  await (await page.$('.ed-post .ed-postfoot button')).click();
  await page.click('.ed-save');
  record('N: Save is clicked while the passage is still on its way', asked && !answered, { asked: true, answered: false }, { asked, answered });
  await page.waitForFunction(() => /^Saved|Not saved|Nothing changed/.test(document.querySelector('.ed-status')?.textContent || ''), { timeout: 15000 });
  const screen = await page.evaluate(() => ({ status: document.querySelector('.ed-status').textContent, passages: document.querySelectorAll('.ed-blocks > .blk[data-kind=passage]').length }));
  record('N: the save waits and succeeds', screen.status.startsWith('Saved'), 'Saved…', screen.status);
  await reloaded(page).catch(() => {});
  const file = quoteLines(read(work, 'articles/sleep.md'));
  same('N: the saved file holds one passage more', file, n0 + 1);
  same('N: the passage blocks on screen equal the passages in the file', screen.passages, file);
  buildAndCheck('N');
});

await run('O', async () => {
  const page = await withKey();
  await openEditor(page, 'sleep');
  await retype(page, await page.$('.ed-blocks > .blk[data-kind=heading] h2'), 'Learning C#');
  await saveAndReload(page);
  const md = read(work, 'articles/sleep.md');
  record('O: the file holds "## Learning C\\#"', md.split('\n').includes('## Learning C\\#'), '## Learning C\\#', md.split('\n').filter(l => l.includes('Learning')));
  const built = read(work, 'site/sleep.html');
  record('O: the built page shows the heading "Learning C#"', built.includes('>Learning C#</h2>'), '<h2>Learning C#</h2>', built.split('\n').filter(l => l.includes('Learning')).map(l => l.slice(0, 200)));
  await openEditor(page, 'sleep');
  const h = await page.evaluate(() => {
    const b = document.querySelector('.ed-blocks > .blk');
    return { kind: b.dataset.kind, mode: b.dataset.mode || 'in place', text: b.querySelector('h2')?.textContent ?? b.querySelector('textarea')?.value };
  });
  record('O: the heading opens again in place', h.kind === 'heading' && h.mode !== 'raw' && h.text === 'Learning C#', { kind: 'heading', mode: 'in place', text: 'Learning C#' }, h);
  sameText('O: serialise() equals the saved file', await serialise(page), md);

  await openEditor(page, 'index');
  await retype(page, await element(page, () => [...document.querySelectorAll('.blk[data-kind=heading] h2')].find(x => x.textContent === 'The attitude'), 'heading The attitude'), 'Use <textarea> now');
  await saveAndReload(page);
  const home = read(work, 'site/index.html');
  const lines = home.split('\n').filter(l => /Use .*now|<textarea/.test(l));
  record('O: the built first page holds no <textarea tag', !home.includes('<textarea'), 'no <textarea', lines);
  const shown = await page.evaluate(() => ({ headings: [...document.querySelectorAll('main h2')].map(x => x.textContent), textareas: document.querySelectorAll('textarea').length }));
  record('O: the first page shows "Use <textarea> now" as text', shown.headings.includes('Use <textarea> now') && !shown.textareas, { heading: 'Use <textarea> now', textareas: 0 }, { ...shown, lines });
});

await run('P', async () => {
  const page = await withKey();
  await openEditor(page, 'index');
  const before = await blockList(page);
  await caretEnd(await textPara(page, 'The path'));
  await page.keyboard.press('Enter');
  await page.keyboard.type('~~~ hello');
  await saveAndReload(page);
  const md = read(work, 'home.md');
  record('P: the file holds the line "~~~ hello"', md.split('\n').includes('~~~ hello'), '~~~ hello', md.split('\n').filter(l => l.includes('hello')));
  buildAndCheck('P');
  await openEditor(page, 'index');
  const after = await blockList(page);
  record('P: at most one block is raw', after.filter(k => k.endsWith('(raw)')).length <= 1, '0 or 1', after);
  same('P: the blocks around the new one are of their normal kinds', JSON.stringify([after[0], ...after.slice(2)]), JSON.stringify(before));
  sameText('P: serialise() equals the saved file', await serialise(page), md);
});

await run('Y', async () => {
  const page = await withKey();
  await openEditor(page, 'feldenkrais');
  const before = read(work, 'articles/feldenkrais.md');
  const [q1, q2, q3] = quoteBlocks(before);
  await control(page, (await blocks(page, 'passage'))[2], 'del');
  await control(page, (await blocks(page, 'passage'))[0], 'down');
  await saveAndReload(page);
  const got = read(work, 'articles/feldenkrais.md');
  same('Y: kept delete: the file holds one passage fewer', quoteLines(got), quoteLines(before) - 1);
  sameText('Y: kept delete: only the delete and the move are in the file', got,
    before.replace('\n\n' + q3, () => '').replace(q1, '\u0000').replace(q2, () => q1).replace('\u0000', () => q2));
  buildAndCheck('Y: kept delete');
});

await run('Q', async () => {
  const page = await withKey();
  for (const [width, height] of [[1409, 749], [1180, 749]]) {
    await page.setViewport({ width, height, deviceScaleFactor: 1 });
    for (const way of ['hovered', 'selected']) {
      await openEditor(page, 'feldenkrais');
      const blk = (await blocks(page, 'passage'))[0];
      await blk.evaluate(b => b.scrollIntoView({ block: 'center' }));
      if (way === 'hovered') await blk.hover(); else { await blk.click(); await page.mouse.move(2, 2); }
      const s = await blk.evaluate(b => ({
        display: getComputedStyle(b.querySelector(':scope > .ed-ctl')).display,
        boxRight: b.querySelector(':scope > .ed-body').getBoundingClientRect().right,
        buttons: [...b.querySelectorAll(':scope > .ed-ctl button')].map(x => { const r = x.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }; }),
        width: document.documentElement.clientWidth, height: innerHeight, overflow: document.documentElement.scrollWidth - innerWidth,
      }));
      const name = `Q: ${width} px, ${way} passage`;
      record(`${name}: four buttons show inside the viewport`, s.display === 'flex' && s.buttons.length === 4 && s.buttons.every(r => r.left >= 0 && r.top >= 0 && r.right <= s.width && r.bottom <= s.height), 'four buttons inside the viewport', s);
      if (width === 1409) record(`${name}: the first button is not over the grey box`, s.buttons[0]?.left >= s.boxRight, `left >= ${s.boxRight}`, s.buttons[0]?.left);
      record(`${name}: no sideways overflow`, s.overflow === 0, 0, s.overflow);
    }
  }
});

// ---------- 1 to 4: faults that a third review found

await run('1', async () => {
  const page = await withKey({ expect500: true });
  let quoteAsked = 0, saves = 0;
  await page.setRequestInterception(true);
  page.on('request', r => {
    const data = r.method() === 'POST' ? r.postData() || '' : '';
    if (/"action":\s*"save"/.test(data)) saves++;
    if (/"action":\s*"quote"/.test(data)) {
      quoteAsked++;
      setTimeout(() => r.respond({ status: 500, contentType: 'application/json', body: '{"error":"The test made this fail."}' }), 1000);
    } else r.continue();
  });
  await openEditor(page, 'sleep');
  const before = read(work, 'articles/sleep.md');
  await retype(page, await page.$('main > h1'), 'Sleep changed');
  await (await button(page, 'main > .ed-add button', 'Passage from a post')).click();
  await page.waitForFunction(() => window.POSTS && document.querySelector('.ed-post'));
  await (await page.$('.ed-post .ed-postfoot button')).click();
  await page.click('.ed-save');
  await sleep(2500);
  const s = await page.$eval('.ed-status', e => ({ text: e.textContent, bad: e.classList.contains('bad') }));
  record('1: the status says "Not saved" in the fault style', quoteAsked === 1 && s.text.startsWith('Not saved') && s.bad, { quoteAsked: 1, text: 'Not saved…', bad: true }, { quoteAsked, ...s });
  same('1: no save request goes out', saves, 0);
  sameText('1: the file is unchanged', read(work, 'articles/sleep.md'), before);
  await caretEnd(await page.$('main > h1'));
  await page.keyboard.type('!');
  const free = await page.evaluate(() => ({ busy: !!window.__editor.state.busy, dimmed: document.body.classList.contains('ed-busy'), title: document.querySelector('main > h1').textContent, selectOff: document.querySelector('.ed-meta select').disabled }));
  record('1: the editor is usable again', !free.busy && !free.dimmed && free.title === 'Sleep changed!' && !free.selectOff, { busy: false, dimmed: false, title: 'Sleep changed!', selectOff: false }, free);
  await page.keyboard.press('Backspace');
  await saveAndReload(page);
  same('1: the second Save sends one save request', saves, 1);
  sameText('1: the second Save saves the title change only', read(work, 'articles/sleep.md'), before.replace(/^title: .*$/m, 'title: Sleep changed'));
  same('1: the same number of passages as before', quoteLines(read(work, 'articles/sleep.md')), quoteLines(before));
});

await run('2', async () => {
  const page = await withKey();
  await openEditor(page, 'sleep');
  await retype(page, await page.$('.ed-blocks > .blk[data-kind=heading] h2'), 'ends\\');
  await saveAndReload(page);
  const md = read(work, 'articles/sleep.md');
  record('2: the file holds "## ends&#92;"', md.split('\n').includes('## ends&#92;'), '## ends&#92;', md.split('\n').filter(l => l.includes('ends')));
  const shown = await page.evaluate(() => ({ h2: [...document.querySelectorAll('main h2')].map(x => x.textContent), hashes: [...document.querySelectorAll('main p')].map(x => x.textContent).filter(t => t.startsWith('##')) }));
  record('2: the built page shows "ends\\" in an h2', shown.h2.includes('ends\\') && !shown.hashes.length, { h2: 'ends\\', hashes: [] }, shown);
  await openEditor(page, 'sleep');
  const h = await page.evaluate(() => {
    const b = document.querySelector('.ed-blocks > .blk');
    return { kind: b.dataset.kind, mode: b.dataset.mode || 'in place', text: b.querySelector('h2')?.textContent ?? b.querySelector('textarea')?.value };
  });
  record('2: the heading opens again in place', h.kind === 'heading' && h.mode !== 'raw' && h.text === 'ends\\', { kind: 'heading', mode: 'in place', text: 'ends\\' }, h);
  sameText('2: serialise() equals the saved file', await serialise(page), md);
});

await run('3', async () => {
  const page = await withKey();
  await openEditor(page, 'index');
  const before = await blockList(page);
  await caretEnd(await textPara(page, 'The path'));
  for (const line of ['~~~ one', 'between', '~~~ two']) {
    await page.keyboard.press('Enter');
    await page.keyboard.type(line);
  }
  await saveAndReload(page);
  const md = read(work, 'home.md');
  record('3: the file holds the three paragraphs', md.includes('\n\n~~~ one\n\nbetween\n\n~~~ two\n\n'), '~~~ one / between / ~~~ two', md.split('\n').filter(l => /~~~|between$/.test(l)));
  await openEditor(page, 'index');
  same('3: the three open as text, none raw, and the blocks after keep their kinds', JSON.stringify(await blockList(page)), JSON.stringify([before[0], 'text', 'text', 'text', ...before.slice(1)]));
  sameText('3: serialise() equals the saved file', await serialise(page), md);
});

await run('4', async () => {
  const page = await withKey();
  await openEditor(page, 'sleep');
  const before = await blockList(page);
  const code = '```\ncode\n\nmore\n```';
  const md = read(work, 'articles/sleep.md').replace('## What it is\n\n', () => '## What it is\n\n' + code + '\n\n');
  if (!md.includes(code)) throw new Error('the test did not add the code block');
  fs.writeFileSync(`${work}/articles/sleep.md`, md);
  await openEditor(page, 'sleep');
  same('4: a code block opens as one raw block, and the blocks after it keep their kinds', JSON.stringify(await blockList(page)), JSON.stringify([before[0], 'raw (raw)', ...before.slice(1)]));
  same('4: the raw block holds the whole code block', await page.$eval('.blk[data-mode=raw] textarea', t => t.value), code);
  sameText('4: serialise() equals the file', await serialise(page), md);
  const posts = page.posts.length;
  await page.click('.ed-save');
  await sleep(700);
  same('4: Save with no change says "Nothing changed."', await page.$eval('.ed-status', e => e.textContent), 'Nothing changed.');
  same('4: and sends nothing', page.posts.length, posts);
  sameText('4: the file is unchanged', read(work, 'articles/sleep.md'), md);
});

// ---------- 6 to 8: the host can give the old version for a moment after a save

// Save a change on `sleep`, and answer the first `stale` document requests after the save with the copy from before it.
async function saveWithOldCopies(stale) {
  execFileSync('python3', ['tools/build.py'], { cwd: work, env: { ...process.env, SITE_COMMIT: 'old-commit' }, stdio: 'ignore' });
  const page = await withKey();
  await openEditor(page, 'sleep');
  const old = await page.evaluate(() => fetch('/sleep.html', { cache: 'no-store' }).then(r => r.text()));
  if (!old.includes('<meta name="commit" content="old-commit">')) throw new Error('the old copy has no old commit');
  const seen = { loads: [], commit: null };
  let saved = false;
  if (stale) await page.setRequestInterception(true);
  page.on('response', async r => {
    if (r.request().method() === 'POST' && r.url().includes('/api/edit')) { saved = true; seen.commit = (await r.json()).commit; }
  });
  page.on('request', r => {
    const load = r.isNavigationRequest() && r.url().endsWith('/sleep.html') && saved;
    if (load) seen.loads.push(Date.now());
    if (!stale) return;
    if (load && seen.loads.length <= stale) r.respond({ status: 200, contentType: 'text/html; charset=utf-8', body: old });
    else r.continue();
  });
  await retype(page, await page.$('.ed-blocks > .blk[data-kind=heading] h2'), 'What it is now');
  await page.click('.ed-save');
  return { page, seen };
}
const until = async (test, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await test()) return true; return false; };
// The state of the page; null while it loads.
const state = page => page.evaluate(() => document.readyState === 'complete' ? {
  commit: document.querySelector('meta[name=commit]')?.content, edWant: sessionStorage.getItem('edWant'),
  editing: document.body.classList.contains('editing'), heading: document.querySelector('main h2')?.textContent,
} : null).catch(() => null);

await run('6', async () => {
  const { page, seen } = await saveWithOldCopies(1);
  let first = null;
  await until(async () => { const s = await state(page); if (s && !s.editing && s.commit === 'old-commit') first = s; return first; }, 20000);
  record('6: the browser first shows the old copy', first, { commit: 'old-commit', heading: 'What it is' }, first);
  await until(() => seen.loads.length >= 2, 8000);
  const gap = seen.loads.length >= 2 ? seen.loads[1] - seen.loads[0] : null;
  record('6: the page loads again by itself within about 5 s', gap !== null && gap <= 5500, 'a second load within 5 s', { msBetweenLoads: gap });
  await until(async () => { const s = await state(page); return s && s.commit === seen.commit && s.edWant === null; }, 8000);
  await sleep(5000);
  const end = await state(page);
  record('6: it ends on the saved version, edWant is gone, not in editing mode', end && end.commit === seen.commit && end.edWant === null && !end.editing && end.heading === 'What it is now',
    { commit: seen.commit, edWant: null, editing: false, heading: 'What it is now' }, end);
  same('6: no further load in the next 5 s (loads after the save)', seen.loads.length, 2);
});

await run('7', async () => {
  const { page, seen } = await saveWithOldCopies(1000);
  await until(() => seen.loads.length >= 6, 40000);
  await sleep(7000);
  same('7: with only old copies the page makes 5 extra loads, not more', seen.loads.length - 1, 5);
  const end = await state(page);
  record('7: the page stops with edWant gone', end && end.edWant === null && !end.editing && end.commit === 'old-commit', { commit: 'old-commit', edWant: null, editing: false }, end);
  const errors = pageErrors.filter(e => e.group === '7');
  record('7: no page error', !errors.length, [], errors);
});

await run('8', async () => {
  const { page, seen } = await saveWithOldCopies(0);
  await until(async () => { const s = await state(page); return s && !s.editing && s.commit === seen.commit; }, 20000);
  await sleep(5000);
  same('8: a normal save ends with exactly one load of the page', seen.loads.length, 1);
  const end = await state(page);
  record('8: the page shows the saved version and edWant is gone', end && end.commit === seen.commit && end.edWant === null, { commit: seen.commit, edWant: null }, end);
});

group = '';
await browser.close();
record('no page errors and no console errors', !pageErrors.length, [], pageErrors);
fs.writeFileSync(`${out}/report.json`, JSON.stringify(results, null, 1));
const failed = results.filter(r => !r.pass);
console.log(`\n${results.length} checks, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
