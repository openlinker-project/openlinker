/**
 * Drives the built apps/web against mocked /v1 routes. The API origin is a dead host
 * (VITE_API_BASE_URL at build time), so every request is answered here or reported as unmocked.
 */
import fs from 'node:fs';
import { me } from '../fixtures/roles.mjs';
import { packers } from '../fixtures/mock-data.mjs';

export const API_ORIGIN = 'http://ol-parity.invalid';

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
      // The mock draws the size-B sheet for the default tracking number and size A after a replace.
      const img = typeof fixtures.__labelImage === 'function' ? fixtures.__labelImage() : 'inpost-b.png';
      try { return route.fulfill({ body: fs.readFileSync(`${mockDir}/etykiety/${img}`), contentType: 'image/png' }); } catch { return route.fulfill({ status: 404, body: '' }); }
    }
    if (m === 'POST' && /\/presence$/.test(path)) return route.fulfill({ json: { others: [] } });
    if (path === '/auth/refresh') return route.fulfill({ json: { access_token: 'parity-token' } });
    if (path === '/auth/me') return route.fulfill({ json: me(role) });
    if (path === '/users/packers') return route.fulfill({ json: { packers } });
    const hit = fixtures[`${m} ${path}`] ?? (m === 'GET' ? fixtures[path] : undefined);
    if (hit !== undefined) {
      // A fixture may be a function (delayed or failing answers): it returns a body, or { __status, __body }.
      const v = typeof hit === 'function' ? await hit() : hit;
      if (v && v.__status) return route.fulfill({ status: v.__status, json: v.__body ?? { message: 'simulated failure' } });
      return route.fulfill({ json: v });
    }
    if (m === 'OPTIONS') return route.fulfill({ status: 204 });
    unmocked.add(`${m} ${path}`);
    return route.fulfill({ status: 404, json: { message: 'unmocked in visual-parity' } });
  });
}

export async function settle(page) {
  await page.evaluate(() => { document.documentElement.dataset.fontSize = 's'; });
  await page.waitForTimeout(1200);
}
