# @openlinker/ui

OpenLinker's design system: tokens, base styles and the shared React components the admin app is built from. The look and the rules are in `DESIGN.md`, next to this file in the repository (it is not part of the install).

## Using it in another repository

Install it from git. The package is private and is not on npm.

- **The app must be built with Vite.** The entry point is TypeScript source (`src/index.ts`), so your build compiles it, and some components read `import.meta.env`. With another bundler, define `import.meta.env` yourself.
- **Do not install from a `pnpm pack` archive without building first.** Packing applies `publishConfig`, which points the entry points at `dist`. `dist` is not committed, so run `pnpm --filter @openlinker/ui build` before you pack.
- Tests and stories are not part of the install.
