// SCRATCH - untracked. One IIFE bundle + one CSS file for the rma-v2 mockup artifact (skill ol-mockup).
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';

import { createChangelogPlugin } from './src/build-time/changelog-plugin';

// Newer main imports 'virtual:openlinker-changelog' in the shell (release centre), so the app's own plugin is needed.
// A static import: vite bundles the config, which resolves the plugin's extensionless imports.
const CHANGELOG = fileURLToPath(new URL('../../CHANGELOG.md', import.meta.url));

// Swap a real app module for a mockup copy, so the proposal can render the REAL page with only the changed
// component replaced (see the skill: "real page, one component swapped"). Key: path under src/; value: file
// under src/_mk_rma-v2/. The copy itself may import the original freely: imports from the mockup folder are
// never swapped.
const SWAP: Record<string, string> = {};
const SRC = fileURLToPath(new URL('./src/', import.meta.url));
function swapModules(): Plugin {
  return {
    name: 'mk-swap', enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!importer || importer.includes('/_mk_rma-v2/') || Object.keys(SWAP).length === 0) return null;
      const hit = await this.resolve(source, importer, { ...options, skipSelf: true });
      const rel = hit?.id.startsWith(SRC) ? hit.id.slice(SRC.length) : null;
      return rel && SWAP[rel] ? `${SRC}_mk_rma-v2/${SWAP[rel]}` : null;
    },
  };
}

export default defineConfig({
  plugins: [swapModules(), react(), createChangelogPlugin({ changelogPath: CHANGELOG, mode: 'production' })],
  publicDir: false,
  // The real shell pulls in every plugin, and @hookform/resolvers cannot see zod from its own .pnpm folder.
  resolve: { alias: { zod: fileURLToPath(new URL('./node_modules/zod', import.meta.url)) } },
  define: { 'process.env.NODE_ENV': '"production"' },
  build: {
    outDir: 'out/rma-v2',
    emptyOutDir: false, // keeps index.html, fonts/ and shots/ that live next to the bundle
    cssCodeSplit: false,
    lib: { entry: 'src/_mk_rma-v2/main.tsx', name: 'Mockup', formats: ['iife'], fileName: () => 'app.js' },
  },
});
