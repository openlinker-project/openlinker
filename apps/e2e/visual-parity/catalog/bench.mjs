/**
 * Bench catalog (mock `#bench`, app `/bench`). Default std scenario: idle + open + closed.
 * Remaining bench states are listed in STATES.md and stubbed in catalog/stubs.mjs.
 */
import { benchFixtures } from '../fixtures/bench.mjs';

const openApp = async (p) => {
  // The queue row is the way into a parcel; "Słuchawki XYZ" is the first line of work 1.
  await p.locator('text=Słuchawki XYZ').first().click({ force: true, timeout: 5000 });
  await p.waitForTimeout(1500);
};
const closeMock = async (m) => {
  await m.waitForTimeout(500);
  await m.evaluate(() => window.__sim({ close: true }));
  await m.waitForTimeout(900);
};

export default [
  {
    id: 'bench-idle', page: 'bench', title: 'Bench, nothing open (scenario open)', roles: ['packer', 'operator'], vps: [1440], themes: ['light'],
    mock: { hash: '#bench', sc: 'open' },
    app: { route: '/bench', fixtures: (role) => benchFixtures({ role }) },
  },
  {
    id: 'bench-open', page: 'bench', title: 'Bench, parcel open (std)', roles: ['packer', 'operator'], vps: [1440], themes: ['light'],
    mock: { hash: '#bench', sc: 'std' },
    app: { route: '/bench', fixtures: (role) => benchFixtures({ role }), steps: openApp },
  },
  {
    id: 'bench-closed', page: 'bench', title: 'Bench, box closed (std)', roles: ['packer', 'operator'], vps: [1440], themes: ['light'],
    mock: { hash: '#bench', sc: 'std', steps: closeMock },
    app: { route: '/bench', fixtures: (role) => benchFixtures({ role, kind: 'closed' }), steps: openApp },
  },
];
