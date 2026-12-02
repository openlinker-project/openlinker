#!/usr/bin/env node
/**
 * Visual parity runner: mock (static) vs app (vite preview of apps/web), same state, same viewport.
 *
 *   node apps/e2e/visual-parity/run.mjs [--page bench] [--state id] [--role r] [--vp 1440|768|390]
 *                                       [--theme light|dark] [--out dir] [--threshold 0.5]
 *                                       [--break-css 'css'] (self-test: injects a deliberate regression into the app side)
 *
 * Build the app once: VITE_API_BASE_URL=http://ol-parity.invalid pnpm --filter @openlinker/web build
 * Not part of any CI project or test:e2e:unattended, on purpose.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { diffPngs } from './lib/diff.mjs';
import { serveStatic, startPreview } from './lib/servers.mjs';
import { prepareApp, settle } from './lib/app.mjs';
import { NOW, TZ } from './fixtures/mock-data.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv[i + 1] : d; };
const out = path.resolve(arg('out', path.join(here, 'out')));
const mockDir = path.resolve(arg('mock-dir', process.env.PARITY_MOCK_DIR ?? '/tmp/claude-1000/-home-nor-projekty-blocky-openlinker-pnpm-10/ea9e917e-cde3-446e-ab7d-657a8518972f/scratchpad/pack-v7'));
const MOCK_PORT = Number(arg('mock-port', 5410));
const APP_PORT = Number(arg('app-port', 5420));
const VP = { 1440: [1440, 900], 768: [768, 1024], 390: [390, 844] };

const catalog = [];
for (const f of fs.readdirSync(path.join(here, 'catalog')).filter((x) => x.endsWith('.mjs'))) {
  catalog.push(...(await import(pathToFileURL(path.join(here, 'catalog', f)).href)).default);
}
const want = { page: arg('page'), state: arg('state'), role: arg('role'), vp: arg('vp'), theme: arg('theme') };
const jobs = [];
for (const e of catalog) {
  if (want.page && e.page !== want.page) continue;
  if (want.state && (want.state.endsWith('*') ? !e.id.startsWith(want.state.slice(0, -1)) : e.id !== want.state)) continue;
  if (arg('match') && !new RegExp(arg('match')).test(e.id)) continue; // --match 'regex' selects entries by id
  if (arg('prefix') && !e.id.startsWith(arg('prefix'))) continue;
  if (e.stub) { jobs.push({ e, stub: true }); continue; }
  for (const role of e.roles) for (const vp of e.vps) for (const theme of e.themes) {
    if ((want.role && role !== want.role) || (want.vp && String(vp) !== want.vp) || (want.theme && theme !== want.theme)) continue;
    jobs.push({ e, role, vp, theme });
  }
}

fs.mkdirSync(out, { recursive: true });
const report = [];
const mockSrv = await serveStatic(mockDir, MOCK_PORT);
const preview = await startPreview(APP_PORT);
// Grayscale text on both sides: the mock paints LCD (colour-fringed) text, the app grayscale text in its composited layers, which is rendering mode and not a UI difference.
const browser = await chromium.launch({ args: ['--disable-lcd-text'] });
const unmocked = new Set();
const mask = async (page, sels, role) => { for (const s of (typeof sels === 'function' ? sels(role) : sels) ?? []) await page.addStyleTag({ content: `${s}{visibility:hidden!important}` }); };

try {
  for (const job of jobs) {
    const { e } = job;
    if (job.stub) { report.push({ id: e.id, page: e.page, role: '-', vp: '-', theme: '-', diffPct: null, mockH: null, appH: null, status: 'stub', title: e.title }); continue; }
    const { role, vp, theme } = job;
    const [W, H] = VP[vp];
    const key = `${e.id}__${role}__${vp}__${theme}`;
    const dir = path.join(out, e.page, key);
    fs.mkdirSync(dir, { recursive: true });
    const ctxOpts = { viewport: { width: W, height: H }, timezoneId: TZ, locale: 'pl-PL', colorScheme: theme };
    const shoot = async (page, file, side) => {
      const clip = typeof e.clip === 'object' ? e.clip[side] : e.clip; // per-side selectors when the two DOMs differ
      if (clip) {
        // bounding-box clip rather than locator.screenshot(): the latter waits for the element to stop animating and never returns on a pulsing state
        // Snap the block to whole pixels first: the app's content above it leaves a fractional offset, and
        // text rasterised at .59px reads as a diff on every glyph although font, size and position agree.
        await page.locator(clip).first().evaluate((el) => {
          const r = el.getBoundingClientRect();
          const ay = r.y + window.scrollY, ax = r.x + window.scrollX; // document coordinates, so the clip scroll does not matter
          const fy = ay - Math.floor(ay), fx = ax - Math.floor(ax);
          if (fy > 0.01) el.style.marginTop = `${(parseFloat(getComputedStyle(el).marginTop) || 0) + (1 - fy)}px`;
          if (fx > 0.01) el.style.marginLeft = `${(parseFloat(getComputedStyle(el).marginLeft) || 0) + (1 - fx)}px`;
        });
        const box = await page.locator(clip).first().boundingBox({ timeout: 10000 });
        if (process.env.PARITY_DEBUG) console.log('clip', side, JSON.stringify(box), await page.evaluate(() => [window.scrollX, window.scrollY, devicePixelRatio, document.documentElement.scrollHeight, JSON.stringify([...document.querySelectorAll('h3')].map((h) => { const r = h.getBoundingClientRect(); return [r.x, r.y + scrollY]; }))]));
        return fs.writeFileSync(file, await page.screenshot({ fullPage: true, clip: box, animations: 'disabled' }));
      }
      return fs.writeFileSync(file, await page.screenshot({ fullPage: true }));
    };
    let status = 'ok';
    try {
      // mock
      const mc = await browser.newContext(ctxOpts);
      const m = await mc.newPage();
      await m.clock.setFixedTime(NOW);
      await m.addInitScript(([co]) => { try { localStorage.setItem('mp:pack-v7:open', 'false'); if (co) localStorage.setItem('ol.mock7.company.v2', JSON.stringify(co)); } catch { /* optional */ } }, [e.mock.co ?? null]);
      if (e.mock.pre) await m.addInitScript((kv) => { for (const [k, v] of Object.entries(kv)) localStorage.setItem(k, JSON.stringify(v)); }, e.mock.pre);
      await m.goto(`http://127.0.0.1:${MOCK_PORT}/index.html?role=${role}&theme=${theme}&lang=pl&look=v8&sc=${e.mock.sc ?? 'std'}${e.mock.q ?? ''}${e.mock.hash ?? '#bench'}`);
      await m.addStyleTag({ content: '.mp{display:none!important}' + (e.mockCss ?? '') }); // mockCss: removes mock-only demo elements (display:none, so layout matches the app)
      await m.waitForTimeout(1800);
      if (e.mock.sim) {
        await m.waitForFunction(() => typeof window.__sim === 'function', null, { timeout: 30000 }); // the mock mounts late on a busy machine
        await m.evaluate((s) => window.__sim(s), e.mock.sim);
      }
      if (e.mock.steps) await e.mock.steps(m, role);
      await m.waitForTimeout(1200);
      if (e.css) await m.addStyleTag({ content: e.css }); // css: normalisation applied to BOTH sides (e.g. the outer page padding the shell owns)
      await mask(m, e.mask, role);
      await shoot(m, path.join(dir, 'mock.png'), 'mock');
      await mc.close();
      // app
      const ac = await browser.newContext(ctxOpts);
      const p = await ac.newPage();
      if (e.app.fakeClock) await p.clock.install({ time: NOW }); else await p.clock.setFixedTime(NOW); // fakeClock: the entry fast-forwards timers (idle lock)
      await prepareApp(p, { role, theme, fixtures: e.app.fixtures(role), mockDir, unmocked });
      await p.goto(`http://127.0.0.1:${APP_PORT}${e.app.route}`);
      await p.waitForTimeout(2500);
      if (e.app.steps) await e.app.steps(p, role);
      await settle(p);
      if (arg('break-css')) await p.addStyleTag({ content: arg('break-css') }); // self-test: a deliberate regression must show up red
      if (e.css) await p.addStyleTag({ content: e.css });
      await mask(p, e.mask, role);
      await shoot(p, path.join(dir, 'app.png'), 'app');
      await ac.close();
      const d = diffPngs(fs.readFileSync(path.join(dir, 'mock.png')), fs.readFileSync(path.join(dir, 'app.png')));
      fs.writeFileSync(path.join(dir, 'diff.png'), d.png);
      if (d.mockH !== d.appH) status = 'height-mismatch';
      report.push({ id: e.id, page: e.page, role, vp, theme, diffPct: Number(d.diffPct.toFixed(3)), mockH: d.mockH, appH: d.appH, status, title: e.title, dir: path.relative(out, dir) });
      console.log(`${key}: ${d.diffPct.toFixed(2)}% (mock ${d.mockH}px, app ${d.appH}px) ${status}`);
    } catch (err) {
      report.push({ id: e.id, page: e.page, role, vp, theme, diffPct: null, mockH: null, appH: null, status: 'error', error: String(err.message).slice(0, 200), title: e.title });
      console.log(`${key}: ERROR ${err.message.slice(0, 120)}`);
    }
  }
} finally {
  await browser.close();
  mockSrv.close();
  preview.kill();
}
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ threshold: Number(arg('threshold', 0.5)), unmocked: [...unmocked].sort(), rows: report }, null, 2));
if (unmocked.size) console.log('unmocked API calls:\n  ' + [...unmocked].sort().join('\n  '));
const { buildGallery } = await import('./report.mjs');
buildGallery(out);
console.log(`gallery: ${path.join(out, 'gallery.html')}`);
process.exit(0);
