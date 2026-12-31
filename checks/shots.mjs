// Needs Node, puppeteer-core and a Chrome. Screenshots at two window sizes, an overflow measure on each page, a test of the box in the side list and a search test.
// node shots.mjs <absolute path of site/> <folder for the pictures>   (CHROME = path of the browser)
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const dir = process.argv[2], out = process.argv[3];
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME, args: ['--no-sandbox'] });
const report = { pages: [], faults: [] };
for (const [w, h, name] of [[1409, 749, 'desk'], [390, 844, 'phone']]) {
  for (const pg of fs.readdirSync(dir).filter(f => f.endsWith('.html')).map(f => f.slice(0, -5))) {
    const shot = ['index', 'library', 'feldenkrais', 'felt-safety', 'jhana'].includes(pg);
    const page = await browser.newPage();
    await page.setViewport({ width: w, height: h, deviceScaleFactor: 1 });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(`file://${dir}/${pg}.html`, { waitUntil: 'load' });
    const m = await page.evaluate(() => ({
      over: document.documentElement.scrollWidth - window.innerWidth, height: document.documentElement.scrollHeight,
      picture: (document.querySelector('.side .pear') || {}).naturalWidth || 0, open: document.getElementById('nav').open,
    }));
    if (shot) {
      await page.screenshot({ path: `${out}/${name}-${pg}-1.png`, captureBeyondViewport: false });
      await page.evaluate(h => window.scrollTo(0, h * 1.6), h);
      await page.screenshot({ path: `${out}/${name}-${pg}-2.png`, captureBeyondViewport: false });
    }
    const row = { page: pg, size: name, overflow_px: m.over, height: m.height, errors };
    if (!m.picture) report.faults.push(`no profile picture in the side list on ${pg} ${name}`);
    if (m.open !== (name === 'desk')) report.faults.push(`the side list is ${m.open ? 'open' : 'closed'} on ${pg} ${name}`);
    if (pg === 'feldenkrais') {
      row.passages = await page.$$eval('.passage', e => e.length);
      if (!row.passages) report.faults.push(`no passages on the article page, ${name}`);
      row.edit = await page.$eval('a.edit', e => e.href).catch(() => '');
      if (!row.edit.endsWith('/edit/main/articles/feldenkrais.md')) report.faults.push(`the pencil link is "${row.edit}" on ${name}`);
      await page.evaluate(() => { window.scrollTo(0, 0); document.getElementById('nav').open = true; document.querySelector('.side').scrollTop = 0; });
      await page.screenshot({ path: `${out}/${name}-feldenkrais-list.png`, captureBeyondViewport: false });
      await page.type('#find', 'metta');
      row.find = await page.$$eval('.side .grp:not(.other) .item', e => e.filter(a => !a.hidden).length);
      if (row.find !== 1) report.faults.push(`the box in the side list leaves ${row.find} articles for "metta" on ${name}`);
      await page.screenshot({ path: `${out}/${name}-feldenkrais-find.png`, captureBeyondViewport: false });
    }
    if (pg === 'library') {
      const total = await page.$eval('#count', e => e.textContent);
      await page.type('#q', 'feldenkrais');
      row.search = { total, feldenkrais: await page.$eval('#count', e => e.textContent), cards: await page.$$eval('.lp', e => e.length) };
      if (!/^[1-9]/.test(row.search.feldenkrais) || row.search.total === row.search.feldenkrais) report.faults.push(`search on ${name}`);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: `${out}/${name}-library-search.png`, captureBeyondViewport: false });
    }
    if (m.over > 0) report.faults.push(`overflow ${m.over}px on ${pg} ${name}`);
    if (errors.length) report.faults.push(`script error on ${pg} ${name}: ${errors[0]}`);
    report.pages.push(row);
    await page.close();
  }
}
await browser.close();
fs.writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 1));
console.log(report.pages.length, 'page loads, widest overflow', Math.max(...report.pages.map(r => r.overflow_px)), 'px;',
  JSON.stringify(report.pages.filter(r => r.search || r.passages).map(r => [r.size, r.page, r.search || { passages: r.passages, find: r.find }])), '\nFAULTS:', report.faults);
process.exit(report.faults.length ? 1 : 0);
