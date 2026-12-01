/**
 * Drives the built apps/web against mocked /v1 routes. The API origin is a dead host
 * (VITE_API_BASE_URL at build time), so every request is answered here or reported as unmocked.
 */
import fs from 'node:fs';
import { me } from '../fixtures/roles.mjs';
import { packers } from '../fixtures/mock-data.mjs';

export const API_ORIGIN = 'http://ol-parity.invalid';

/** A fixture may be HANG (never answers: the loading state) or FAIL(status) (an error state). */
const reply = (route, v) => (v?.__hang ? undefined : v?.__status ? route.fulfill({ status: v.__status, json: { message: 'parity: forced failure' } }) : route.fulfill({ json: v }));

export async function prepareApp(page, { role, theme, fixtures, mockDir, unmocked }) {
  await page.addInitScript(([t]) => { try { localStorage.setItem('openlinker.theme', t); localStorage.setItem('openlinker.locale', 'pl'); } catch { /* storage is optional */ } }, [theme]);
  await page.route(`${API_ORIGIN}/**`, async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const path = u.pathname.replace(/^\/v\d+/, '');
    const m = req.method();
    if (path.startsWith('/__img/')) {
      try { return route.fulfill({ body: fs.readFileSync(`${mockDir}/products/${path.split('/').pop()}`), contentType: 'image/jpeg' }); } catch { return route.fulfill({ status: 404, body: '' }); }
    }
    if (/\/documents\/label\/preview$/.test(path)) {
      try { return route.fulfill({ body: fs.readFileSync(`${mockDir}/etykiety/inpost-b.png`), contentType: 'image/png' }); } catch { return route.fulfill({ status: 404, body: '' }); }
    }
    if (m === 'POST' && /\/presence$/.test(path)) return route.fulfill({ json: { others: [] } });
    if (path === '/auth/refresh') return route.fulfill({ json: { access_token: 'parity-token' } });
    if (path === '/auth/me') return route.fulfill({ json: me(role) });
    if (path === '/users/packers') return route.fulfill({ json: { packers: fixtures['/users/packers'] ?? packers } });
    // A fixture keyed 'POST /path' (or 'GET /path') may be a function of the parsed body, so a write can answer with new state.
    const wf = fixtures[`${m} ${path}`];
    if (wf !== undefined) { let body = null; try { body = JSON.parse(req.postData() ?? 'null'); } catch { /* no body */ } return reply(route, typeof wf === 'function' ? wf(body, u) : wf); }
    if (m === 'GET' && fixtures[path] !== undefined) return reply(route, fixtures[path]);
    if (m === 'OPTIONS') return route.fulfill({ status: 204 });
    unmocked.add(`${m} ${path}`);
    return route.fulfill({ status: 404, json: { message: 'unmocked in visual-parity' } });
  });
}

export async function settle(page) {
  await page.evaluate(() => { document.documentElement.dataset.fontSize = 's'; });
  await page.waitForTimeout(1200);
}
