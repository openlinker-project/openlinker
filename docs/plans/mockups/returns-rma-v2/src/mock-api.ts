// SCRATCH - untracked. Fake backend for the mockup: the REAL app shell (AppProviders + AppShell) talks to
// window.fetch, so we answer it here. Import this file FIRST in main.tsx, before anything that builds an
// api client. Add per-mockup answers with `route(...)` in content.tsx; unmatched calls answer `{}` and are
// logged once, so a missing route shows up in the check script's console dump instead of a blank screen.

// The copy is Polish, so the real shell must be too (headless browsers report en-US). openlinker.locale is the
// app's own stored choice (shared/i18n/resolve-locale.ts); set here because this file is imported first.
try { localStorage.setItem('openlinker.locale', 'pl'); } catch { /* storage blocked: shell follows the browser */ }

type Json = unknown;
type Handler = (url: URL, init?: RequestInit) => Json | Response | Promise<Json | Response>;
const routes: { method: string; test: RegExp; handler: Handler }[] = [];

/** Register a fake endpoint. `path` is a RegExp tested against the URL pathname (API base stripped). */
export function route(method: string, path: RegExp, handler: Handler): void {
  routes.unshift({ method: method.toUpperCase(), test: path, handler });
}

const list = (total: number) => (): Json => ({ items: [], data: [], total, limit: 1, offset: 0 });

// Session: an admin, so every nav item the real app shows is visible.
route('POST', /\/auth\/refresh$/, () => ({ access_token: 'mock.mock.mock', token_type: 'Bearer', expires_in: 3600 }));
route('GET', /\/auth\/me$/, () => ({
  id: 'u-1', username: 'admin', email: 'admin@openlinker.local', role: 'admin',
  permissions: ['orders:write', 'connections:write', 'settings:write', 'products:write', 'bench:write'],
  analyticsConsent: true, packStationLabel: null,
}));
route('POST', /\/auth\/logout$/, () => ({}));
route('GET', /\/system\/config$/, () => ({ demoMode: false }));
// The release centre behind "Powiadomienia" in the top bar, nothing new to show.
route('GET', /\/release-state$/, () => ({ enabled: true, cursor: { lastSeenVersion: '0.24.0', skipDialog: true, updatedAt: '2026-12-21T10:00:00.000Z' }, user: [], installation: [] }));
// Sidebar count probes (use-nav-counts): plausible, stable numbers.
route('GET', /\/connections$/, () => []);
route('GET', /\/orders$/, list(128));
route('GET', /\/customers$/, list(342));
route('GET', /\/listings$/, list(511));
route('GET', /\/sync\/jobs$/, list(0));
route('GET', /\/products$/, list(511));
route('GET', /\/webhook-deliveries$/, list(0));

const seen = new Set<string>();
const realFetch = window.fetch.bind(window);

window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const raw = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const url = new URL(raw, location.href);
  // The API base (VITE_API_BASE_URL) is never the artifact's own origin, so same-origin calls are the
  // artifact's own files (fonts, shots) and go to the network as usual.
  if (url.origin === location.origin) {
    return realFetch(input, init);
  }
  const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
  const path = url.pathname.replace(/^\/v\d+/, '');
  const hit = routes.find((r) => r.method === method && r.test.test(path));
  if (!hit) {
    const key = `${method} ${path}`;
    if (!seen.has(key)) { seen.add(key); console.debug('[mock-api] unmatched', key); }
  }
  const body = hit ? await hit.handler(url, init) : {};
  await new Promise((r) => setTimeout(r, 60));
  // A handler may return a Response itself, for a non-200 answer (a 404 the real page expects, a failed write).
  if (body instanceof Response) return body;
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
