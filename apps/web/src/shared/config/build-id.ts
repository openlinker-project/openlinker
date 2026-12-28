/**
 * Id of the running build (#4466), injected by `vite.config.ts`. Empty in dev
 * and in tests, where there is no published build to compare with: consumers
 * must read empty as "unknown" and stay quiet.
 */
declare const __BUILD_ID__: string;

export const BUILD_ID: string = typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : '';
