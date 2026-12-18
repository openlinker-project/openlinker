#!/usr/bin/env node
/**
 * Motion parity: mock vs app, frame by frame.
 *
 *   node apps/e2e/visual-parity/motion.mjs [--motion id] [--out dir] [--threshold 0.5] [--points 0,25,50,75,100]
 *
 * Per motion, on both sides: the document timeline is frozen through CDP (`Animation.setPlaybackRate` 0) BEFORE the
 * trigger, so every animation and transition the action creates starts at time 0 and waits. Then
 *   1. the animation signatures are compared (keyframes, delay, duration, iterations, easing, fill, direction;
 *      names are not compared: `b6-in` and `bench-in` are the same motion), and
 *   2. at each progress point every animation is seeked (Web Animations API, `currentTime = p * span`, `span` = the
 *      longest finite end time), both pages are screenshotted and pixel-diffed with lib/diff.mjs.
 * View transitions show up in `document.getAnimations()` as `::view-transition-*` pseudo-element animations, so
 * they are seeked the same way. JS-staged sequences (the parcel switch) are captured stage by stage in real time
 * (see `stages`), because their animations are created by timers, not by the trigger.
 *
 * Writes <out>/report.json in the run.mjs row format (page `motion`, one row per motion and progress point) plus
 * <out>/motion-signatures.json, and the same gallery.html. Build the app first (see run.mjs).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { diffPngs } from './lib/diff.mjs';
import { serveStatic, startPreview } from './lib/servers.mjs';
import { prepareApp } from './lib/app.mjs';
import { NOW, TZ } from './fixtures/mock-data.mjs';
import { scene, std, toLine } from './fixtures/bench-b1.mjs';
import { hr } from './fixtures/mock-data.mjs';
import { openRow, liveScene, closedP } from './catalog/bench-b1.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => { const i = process.argv.indexOf('--' + n); return i > -1 ? process.argv[i + 1] : d; };
const out = path.resolve(arg('out', path.join(here, 'out-motion')));
const mockDir = path.resolve(arg('mock-dir', process.env.PARITY_MOCK_DIR ?? '/tmp/claude-1000/-home-nor-projekty-blocky-openlinker-pnpm-10/ea9e917e-cde3-446e-ab7d-657a8518972f/scratchpad/pack-v7'));
const MOCK_PORT = Number(arg('mock-port', 5430));
const APP_PORT = Number(arg('app-port', 5440));
const POINTS = arg('points', '0,25,50,75,100').split(',').map(Number);
const THRESHOLD = Number(arg('threshold', 0.5));
const ROLE = 'packer';
const VPW = [1440, 900];

// ---- in-page helpers (serialised into both pages)
/** Signatures of the animations inside `scope`, names left out. */
const signatures = ([scope, ignore]) => {
  const inScope = (a) => {
    const e = a.effect; if (!e) return false;
    if (e.pseudoElement) return true; // view-transition pseudos hang off <html>
    const t = e.target; return !!t && !!t.closest && !!t.closest(scope) && !t.closest(ignore);
  };
  const skip = new Set(['offset', 'computedOffset', 'easing', 'composite']);
  const round = (v) => String(v).replace(/-?\d*\.\d+/g, (n) => String(Math.round(parseFloat(n) * 1000) / 1000));
  return document.getAnimations().filter(inScope).map((a) => {
    const e = a.effect; const t = e.getTiming(); const c = e.getComputedTiming();
    const kind = a.constructor.name; // CSSAnimation | CSSTransition | Animation
    const kfs = e.getKeyframes().map((k) => ({ o: round(k.computedOffset ?? k.offset), e: k.easing === 'linear' ? '' : round(k.easing), p: Object.fromEntries(Object.entries(k).filter(([n]) => !skip.has(n)).map(([n, v]) => [n, round(v)])) }));
    // A view-transition group animates the old box to the new one: its keyframes are layout geometry, not motion.
    const geom = e.pseudoElement && e.pseudoElement.startsWith('::view-transition-group');
    const body = geom ? 'geometry' : kind === 'CSSTransition' ? `transition:${a.transitionProperty}:${JSON.stringify(kfs)}` : `${e.pseudoElement ? 'vt:' : ''}${JSON.stringify(kfs)}`;
    const pseudo = e.pseudoElement ? e.pseudoElement.replace(/\(.*\)/, '(*)') : '';
    return `${kind}|${pseudo}|${body}|d${round(t.delay)}|D${round(t.duration)}|i${t.iterations}|${round(t.easing)}|${t.fill}|${t.direction}|${c.endTime === Infinity ? 'inf' : 'fin'}`;
  }).sort();
};
/** Seeks every animation of the document to `p` of the longest finite end time. */
const seek = ([scope, ignore, p]) => {
  const all = document.getAnimations();
  const inScope = all.filter((a) => { const e = a.effect; if (!e) return false; if (e.pseudoElement) return true; const t = e.target; return !!t && !!t.closest && !!t.closest(scope) && !t.closest(ignore); });
  const span = Math.max(0, ...inScope.map((a) => a.effect.getComputedTiming().endTime).filter((x) => Number.isFinite(x)));
  const t = (p / 100) * span;
  for (const a of all) { try { a.pause(); a.currentTime = t; } catch { /* a finished-and-removed animation */ } }
  return span;
};

// ---- the motions
const SC = { mock: { hash: '#bench', sc: 'std' } };
const scanMock = (code) => async (m) => { await m.keyboard.type(code, { delay: 0 }); await m.keyboard.press('Enter'); };
const scanApp = scanMock;
const clickMock = (name) => async (pg) => { await pg.getByRole('button', { name }).first().click({ force: true }); };
const EAN = { good: '5901234567890', wrong: '5907700112233', over: '5909876543210' };

/** The app's answer to the last scan: the box closes. */
const closingScene = (r) => {
  const f = scene(r, { p: { lines: std({ e: { v: 0 } }).map((l) => toLine(l)) } });
  const almost = f['/bench/work/1/parcel'];
  const lines = almost.lines.map((l) => (l.workLineId === 'e' ? { ...l } : { ...l, verifiedQuantity: l.requiredQuantity }));
  let state = { ...almost, lines };
  const closed = () => ({ ...state, lines: lines.map((l) => ({ ...l, verifiedQuantity: l.requiredQuantity })), closedAt: hr(14, 2), packedByUserId: 'u1', packedByName: 'Tomasz N.', channels: [{ connectionId: 'c-allegro', role: 'source', state: 'ok', at: hr(14, 2) }, { connectionId: 'c-shop', role: 'mirror', state: 'ok', at: hr(14, 2) }] });
  f['GET /bench/work/1/parcel'] = () => state;
  f['POST /bench/work/1/verifications'] = () => { state = closed(); return { outcome: 'verified', reason: null, parcel: state }; };
  return f;
};

const MOTIONS = [
  { id: 'scan-ok', title: 'A good scan: the answer slides in and flashes green, the unit tile presses, the counter flips', mock: { ...SC.mock, trigger: scanMock(EAN.good) }, app: { route: '/bench', fixtures: liveScene, prepare: openRow(), trigger: scanApp(EAN.good) } },
  { id: 'scan-wrong', title: 'A wrong scan: red flash and nudge', mock: { ...SC.mock, trigger: scanMock(EAN.wrong) }, app: { route: '/bench', fixtures: liveScene, prepare: openRow(), trigger: scanApp(EAN.wrong) } },
  { id: 'scan-over', title: 'An over-scan: the answer warns', mock: { ...SC.mock, trigger: scanMock(EAN.over) }, app: { route: '/bench', fixtures: liveScene, prepare: openRow(), trigger: scanApp(EAN.over) } },
  { id: 'box-closes', title: 'The last scan closes the box: carton flaps (user override), tape, slip, glow lean', userOverride: 'the carton flaps hinge open, no whole-box rotate', mock: { ...SC.mock, trigger: async (m) => { await m.evaluate(() => window.__sim({ close: true })); } }, app: { route: '/bench', fixtures: closingScene, prepare: openRow(), trigger: scanApp('5906677889900') }, wait: 2600 },
  { id: 'rail-collapse', title: 'The queue collapses to the rail: columns slide, the rail swaps in', mock: { ...SC.mock, trigger: clickMock(/Schowaj kolejkę/) }, app: { route: '/bench', fixtures: liveScene, prepare: openRow(), trigger: clickMock(/Schowaj kolejkę/) } },
  { id: 'rail-expand', title: 'The rail expands to the queue', mock: { ...SC.mock, prepare: clickMock(/Schowaj kolejkę/), trigger: clickMock(/Pokaż kolejkę/) }, app: { route: '/bench', fixtures: liveScene, prepare: async (p) => { await openRow()(p); await clickMock(/Schowaj kolejkę/)(p); }, trigger: clickMock(/Pokaż kolejkę/) } },
];

// ---- run
const ctxOpts = (theme) => ({ viewport: { width: VPW[0], height: VPW[1] }, timezoneId: TZ, locale: 'pl-PL', colorScheme: theme });
fs.mkdirSync(out, { recursive: true });
const mockSrv = await serveStatic(mockDir, MOCK_PORT);
const preview = await startPreview(APP_PORT);
const browser = await chromium.launch({ args: ['--disable-lcd-text'] });
const rows = []; const sigReport = [];
const want = arg('motion');
const hideMocks = '.mp{display:none!important}.b6-demo-link{display:none!important}';
/** Waits until no finite animation is still running in the page (a parcel opening, a flash), so the freeze catches the TRIGGER's animations only. */
const settleFinite = async (page, ms = 20000) => {
  const t0 = Date.now();
  for (;;) {
    const busy = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime ?? Infinity)).length);
    if (!busy || Date.now() - t0 > ms) return;
    await page.waitForTimeout(250);
  }
};
/** After the trigger: waits until the number of animations stops changing for 900 ms. */
const settleCount = async (page, ms = 12000) => {
  const t0 = Date.now(); let last = -1; let since = Date.now();
  for (;;) {
    const n = await page.evaluate(() => document.getAnimations().length);
    if (n !== last) { last = n; since = Date.now(); }
    if (Date.now() - since > 900 || Date.now() - t0 > ms) return;
    await page.waitForTimeout(150);
  }
};
const freeze = async (page) => { const s = await page.context().newCDPSession(page); await s.send('Animation.enable'); await s.send('Animation.setPlaybackRate', { playbackRate: 0 }); return s; };

// ---- staged motions: the animations are created by TIMERS, so the page clock is virtual (Playwright clock) and the
// timeline frozen; at each checkpoint the set of live animations is compared and framed at the start and the end of what is running.
const switchScene = (r) => {
  const f = liveScene(r);
  const next = scene(r, { id: '2', p: { orderReference: '123456788', buyerName: 'Anna Nowak', dispatchByAt: hr(14, 40),
    lines: [toLine({ id: 'k', name: 'Etui silikonowe XYZ', attrs: 'Czarny', sku: 'ETUI-XYZ-BLK', ean: '5905566778899', bin: 'G-04 · P1', qty: 1, v: 0 }), toLine({ id: 'l', name: 'Ładowarka sieciowa USB-C 20W', attrs: 'Biały', sku: 'LAD-USB-C-20', ean: '5909876543210', bin: 'D-03 · P2', qty: 1, v: 0 })] } });
  for (const [k, v] of Object.entries(next)) if (k.startsWith('/bench/work/2/')) f[k] = v;
  return f;
};
const STAGED = [
  { id: 'parcel-switch', title: 'Opening another parcel: slide out, (skeleton), slide in piece by piece', checkpoints: [0, 120, 250, 330, 500, 800, 1300],
    mock: { prepare: async (m) => { await m.evaluate(() => window.__sim({ load: 'fast' })); }, trigger: async (m) => { await m.locator('text=Etui XYZ').first().click({ force: true }); } },
    app: { fixtures: switchScene, prepare: openRow(), trigger: async (p) => { await p.locator('text=Etui XYZ').first().click({ force: true }); } } },
];
async function runStaged(mo) {
  const theme = 'light';
  const mc = await browser.newContext(ctxOpts(theme)); mc.setDefaultTimeout(120000); const m = await mc.newPage();
  await m.clock.install({ time: NOW });
  await m.addInitScript(() => { try { localStorage.setItem('mp:pack-v7:open', 'false'); } catch { /* optional */ } });
  await m.goto(`http://127.0.0.1:${MOCK_PORT}/index.html?role=${ROLE}&theme=${theme}&lang=pl&look=v8&sc=std#bench`, { waitUntil: 'domcontentloaded' });
  await m.addStyleTag({ content: hideMocks });
  await m.clock.runFor(4000);
  await mo.mock.prepare(m); await m.clock.runFor(2000);
  const ac = await browser.newContext(ctxOpts(theme)); ac.setDefaultTimeout(120000); const p = await ac.newPage();
  await p.clock.install({ time: NOW });
  await prepareApp(p, { role: ROLE, theme, fixtures: mo.app.fixtures(ROLE), mockDir, unmocked: new Set() });
  await p.goto(`http://127.0.0.1:${APP_PORT}/bench`, { waitUntil: 'domcontentloaded' });
  await p.evaluate(() => { document.documentElement.dataset.fontSize = 's'; });
  await p.waitForSelector('text=Słuchawki XYZ', { timeout: 90000 });
  await p.clock.runFor(1500);
  await mo.app.prepare(p); await p.waitForTimeout(800); await p.clock.runFor(3000);
  await freeze(m); await freeze(p);
  await mo.mock.trigger(m); await mo.app.trigger(p);
  let at = 0;
  const sigRows = [];
  for (const cp of mo.checkpoints) {
    const d = cp - at; at = cp;
    if (d > 0) { await m.clock.runFor(d); await p.clock.runFor(d); await p.waitForTimeout(250); await m.waitForTimeout(150); }
    const ms = await m.evaluate(signatures, ['.b7-root', '.b7-glow']); const as = await p.evaluate(signatures, ['.bench-station, .toast, .toast-region', '.dashboard-glow']);
    const count = (a) => a.reduce((acc, x) => acc.set(x, (acc.get(x) ?? 0) + 1), new Map());
    const cm = count(ms), ca = count(as);
    const onlyMock = [...cm].filter(([x, n]) => (ca.get(x) ?? 0) < n).map(([x]) => x);
    const onlyApp = [...ca].filter(([x, n]) => (cm.get(x) ?? 0) < n).map(([x]) => x);
    sigRows.push({ at: cp, mock: ms.length, app: as.length, onlyMock, onlyApp });
    console.log(`  ${mo.id}@${cp}ms: signatures mock ${ms.length} / app ${as.length}, only in mock ${onlyMock.length}, only in app ${onlyApp.length}`);
    for (const pt of [0, 100]) {
      const key = `${mo.id}__t${String(cp).padStart(4, '0')}__p${String(pt).padStart(3, '0')}`;
      const dir = path.join(out, 'motion', key); fs.mkdirSync(dir, { recursive: true });
      await m.evaluate(seek, ['.b7-root', '.b7-glow', pt]); await p.evaluate(seek, ['.bench-station, .toast, .toast-region', '.dashboard-glow', pt]);
      await m.waitForTimeout(100); await p.waitForTimeout(100);
      fs.writeFileSync(path.join(dir, 'mock.png'), await m.screenshot()); fs.writeFileSync(path.join(dir, 'app.png'), await p.screenshot());
      const df = diffPngs(fs.readFileSync(path.join(dir, 'mock.png')), fs.readFileSync(path.join(dir, 'app.png')));
      fs.writeFileSync(path.join(dir, 'diff.png'), df.png);
      rows.push({ id: key, page: 'motion', role: ROLE, vp: 1440, theme, diffPct: Number(df.diffPct.toFixed(3)), mockH: df.mockH, appH: df.appH, status: 'ok', title: `${mo.title} (t=${cp} ms, ${pt}% of what is running)`, dir: path.relative(out, dir) });
      console.log(`  ${key}: ${df.diffPct.toFixed(2)}%`);
    }
  }
  sigReport.push({ id: mo.id, staged: true, checkpoints: sigRows });
  await mc.close(); await ac.close();
}

try {
  for (const mo of STAGED) {
    if (want && mo.id !== want) continue;
    try { await runStaged(mo); } catch (err) { rows.push({ id: mo.id, page: 'motion', role: ROLE, vp: 1440, theme: 'light', diffPct: null, mockH: null, appH: null, status: 'error', error: String(err.message).slice(0, 200), title: mo.title }); console.log(`${mo.id}: ERROR ${err.message.slice(0, 160)}`); }
  }
  for (const mo of MOTIONS) {
    if (want && mo.id !== want) continue;
    const theme = 'light';
    try {
      // mock
      const mc = await browser.newContext(ctxOpts(theme)); mc.setDefaultTimeout(120000); const m = await mc.newPage();
      await m.clock.setFixedTime(NOW);
      await m.addInitScript(() => { try { localStorage.setItem('mp:pack-v7:open', 'false'); } catch { /* optional */ } });
      await m.goto(`http://127.0.0.1:${MOCK_PORT}/index.html?role=${ROLE}&theme=${theme}&lang=pl&look=v8&sc=${mo.mock.sc}${mo.mock.hash}`, { waitUntil: 'domcontentloaded' });
      await m.addStyleTag({ content: hideMocks });
      await m.waitForTimeout(1800);
      if (mo.mock.prepare) await mo.mock.prepare(m);
      await m.evaluate(() => { document.activeElement?.blur(); });
      await m.mouse.move(700, 880);
      await m.waitForTimeout(600);
      await settleFinite(m);
      await freeze(m);
      await mo.mock.trigger(m);
      await settleCount(m);
      const mockSig = await m.evaluate(signatures, ['.b7-root', '.b7-glow']);
      // app
      const ac = await browser.newContext(ctxOpts(theme)); ac.setDefaultTimeout(120000); const p = await ac.newPage();
      await p.clock.setFixedTime(NOW);
      await prepareApp(p, { role: ROLE, theme, fixtures: mo.app.fixtures(ROLE), mockDir, unmocked: new Set() });
      await p.goto(`http://127.0.0.1:${APP_PORT}${mo.app.route}`, { waitUntil: 'domcontentloaded' });
      await p.waitForTimeout(2500); await p.waitForSelector('text=Słuchawki XYZ', { timeout: 90000 }).catch(() => undefined);
      await p.evaluate(() => { document.documentElement.dataset.fontSize = 's'; });
      if (mo.app.prepare) await mo.app.prepare(p);
      await p.evaluate(() => { document.activeElement?.blur(); });
      await p.mouse.move(700, 880);
      await p.waitForTimeout(600);
      await settleFinite(p);
      await freeze(p);
      await mo.app.trigger(p);
      await settleCount(p);
      const appSig = await p.evaluate(signatures, ['.bench-station, .toast, .toast-region', '.dashboard-glow']);
      // signatures
      const count = (a) => a.reduce((acc, s) => acc.set(s, (acc.get(s) ?? 0) + 1), new Map());
      const cm = count(mockSig), ca = count(appSig);
      const onlyMock = [...cm].filter(([s, n]) => (ca.get(s) ?? 0) < n).map(([s]) => s);
      const onlyApp = [...ca].filter(([s, n]) => (cm.get(s) ?? 0) < n).map(([s]) => s);
      sigReport.push({ id: mo.id, mock: mockSig.length, app: appSig.length, onlyMock, onlyApp, userOverride: mo.userOverride ?? null });
      console.log(`${mo.id}: signatures mock ${mockSig.length} / app ${appSig.length}, only in mock ${onlyMock.length}, only in app ${onlyApp.length}`);
      // frames
      for (const pt of POINTS) {
        const key = `${mo.id}__p${String(pt).padStart(3, '0')}`;
        const dir = path.join(out, 'motion', key); fs.mkdirSync(dir, { recursive: true });
        const ms = await m.evaluate(seek, ['.b7-root', '.b7-glow', pt]); const as = await p.evaluate(seek, ['.bench-station, .toast, .toast-region', '.dashboard-glow', pt]);
        await m.waitForTimeout(120); await p.waitForTimeout(120);
        fs.writeFileSync(path.join(dir, 'mock.png'), await m.screenshot());
        fs.writeFileSync(path.join(dir, 'app.png'), await p.screenshot());
        const d = diffPngs(fs.readFileSync(path.join(dir, 'mock.png')), fs.readFileSync(path.join(dir, 'app.png')));
        fs.writeFileSync(path.join(dir, 'diff.png'), d.png);
        rows.push({ id: key, page: 'motion', role: ROLE, vp: 1440, theme, diffPct: Number(d.diffPct.toFixed(3)), mockH: d.mockH, appH: d.appH, status: 'ok', title: `${mo.title} (${pt}%, span mock ${Math.round(ms)}ms / app ${Math.round(as)}ms)`, dir: path.relative(out, dir) });
        console.log(`  ${key}: ${d.diffPct.toFixed(2)}% (span mock ${Math.round(ms)} ms, app ${Math.round(as)} ms)`);
      }
      await mc.close(); await ac.close();
    } catch (err) {
      rows.push({ id: mo.id, page: 'motion', role: ROLE, vp: 1440, theme: 'light', diffPct: null, mockH: null, appH: null, status: 'error', error: String(err.message).slice(0, 200), title: mo.title });
      console.log(`${mo.id}: ERROR ${err.message.slice(0, 160)}`);
    }
  }
} finally {
  await browser.close(); mockSrv.close(); preview.kill();
}
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify({ threshold: THRESHOLD, unmocked: [], rows }, null, 2));
fs.writeFileSync(path.join(out, 'motion-signatures.json'), JSON.stringify(sigReport, null, 2));
const { buildGallery } = await import('./report.mjs');
buildGallery(out);
console.log(`gallery: ${path.join(out, 'gallery.html')}`);
process.exit(0);
