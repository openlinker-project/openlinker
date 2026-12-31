#!/usr/bin/env node
/**
 * claude.ai preview guard
 *
 * Fails `pnpm lint` when a component exported from `libs/ui/src/index.ts` has no
 * `.design-sync/previews/<Name>.tsx`, or when a preview names a component the package no
 * longer exports.
 *
 * Why: `/design-sync` publishes the package to the "OpenLinker UI" Design System artifact on
 * claude.ai, and a component without a preview reaches it as a grey card that shows nothing.
 * The skills ask for a preview, but a rule in prose is forgotten; this makes it a failing
 * check instead. A stale preview is just as wrong: it would document something that is gone.
 *
 * Some components are only meaningful inside another one (Dialog parts, Tooltip parts,
 * providers). They are shown in their parent's preview and listed in ALLOWED_WITHOUT_PREVIEW
 * with the parent that shows them. That list may only shrink: an entry whose preview now
 * exists fails too, so the list never lies.
 *
 * Constants (`ALL_CAPS`) and value lists (`*Values`) are exported too but are not
 * components, so they are skipped.
 *
 * Run with `--self-check` to exercise the parser on synthetic input. An empty corpus is
 * fatal: a guard that finds nothing to check must not report green.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const INDEX = resolve(ROOT, 'libs/ui/src/index.ts');
const PREVIEWS = resolve(ROOT, '.design-sync/previews');

/** Component -> the preview that shows it. */
const ALLOWED_WITHOUT_PREVIEW = {
  AccessDeniedState: 'ErrorState (same feedback-state family)',
  CommandPaletteTrigger: 'CommandPalette',
  DensityPicker: 'DensityToggle',
  DialogClose: 'Dialog',
  DialogContent: 'Dialog',
  DialogDescription: 'Dialog',
  DialogFooter: 'Dialog',
  DialogTitle: 'Dialog',
  DialogTrigger: 'Dialog',
  DropdownMenuAnimatedContent: 'DropdownMenu',
  DropdownMenuContent: 'DropdownMenu',
  DropdownMenuItem: 'DropdownMenu',
  DropdownMenuLabel: 'DropdownMenu',
  DropdownMenuSeparator: 'DropdownMenu',
  DropdownMenuTrigger: 'DropdownMenu',
  FilterChecks: 'FilterCheck',
  KpiGrid: 'KpiCard',
  MotionProvider: 'a provider, renders nothing of its own',
  PopoverClose: 'Popover',
  PopoverContent: 'Popover',
  PopoverTrigger: 'Popover',
  SettingsIndexList: 'SettingsIndexRow',
  SortStack: 'SortField',
  StaticSortLabel: 'SortField',
  StatusCardBadge: 'StatusCard',
  TabsContent: 'Tabs',
  TabsList: 'Tabs',
  TabsTrigger: 'Tabs',
  TooltipAnimatedContent: 'Tooltip',
  TooltipContent: 'Tooltip',
  TooltipProvider: 'a provider, renders nothing of its own',
  TooltipTrigger: 'Tooltip',
};

/** Value names exported by `export { A, B as C } from '...'`, minus non-components. */
export function exportedComponents(source) {
  const names = [];
  for (const match of source.matchAll(/^export\s*\{([^}]*)\}\s*from/gm)) {
    for (const part of match[1].split(',')) {
      const name =
        part
          .trim()
          .split(/\s+as\s+/)
          .pop()
          ?.trim() ?? '';
      if (!/^[A-Z]/.test(name)) continue;
      if (/^[A-Z0-9_]+$/.test(name) || name.endsWith('Values')) continue;
      names.push(name);
    }
  }
  return names;
}

function selfCheck() {
  const sample = [
    "export { Button } from './button';",
    "export type { ButtonProps } from './button';",
    "export { Dialog, DialogTitle as Title, useDialog } from './dialog';",
    "export { EASE_OUT, ToneValues } from './motion';",
    "export * from './labels';",
  ].join('\n');
  const got = exportedComponents(sample).join(',');
  const want = 'Button,Dialog,Title';
  if (got !== want) {
    console.error(`check-design-sync-previews self-check failed: got ${got}, want ${want}`);
    process.exit(1);
  }
  console.log('check-design-sync-previews self-check ok');
}

if (process.argv.includes('--self-check')) {
  selfCheck();
  process.exit(0);
}

const components = exportedComponents(readFileSync(INDEX, 'utf8'));
const previews = new Set(
  readdirSync(PREVIEWS)
    .filter((file) => file.endsWith('.tsx'))
    .map((file) => file.slice(0, -'.tsx'.length))
);
if (components.length === 0 || previews.size === 0) {
  console.error('check-design-sync-previews: found no components or no previews, refusing to pass');
  process.exit(1);
}

const exported = new Set(components);
const problems = [];
for (const name of components) {
  const allowed = name in ALLOWED_WITHOUT_PREVIEW;
  if (!previews.has(name) && !allowed) {
    problems.push(
      `${name}: no .design-sync/previews/${name}.tsx (it would reach claude.ai as a grey card)`
    );
  }
  if (previews.has(name) && allowed) {
    problems.push(`${name}: has a preview now, so remove it from ALLOWED_WITHOUT_PREVIEW`);
  }
}
for (const name of previews) {
  if (!exported.has(name))
    problems.push(`${name}.tsx: previews a component libs/ui no longer exports`);
}
for (const name of Object.keys(ALLOWED_WITHOUT_PREVIEW)) {
  if (!exported.has(name))
    problems.push(`${name}: listed in ALLOWED_WITHOUT_PREVIEW but not exported any more`);
}

if (problems.length > 0) {
  console.error('check-design-sync-previews: claude.ai previews are out of step with libs/ui:');
  for (const problem of problems) console.error(`  - ${problem}`);
  console.error('Add or remove the preview (see .claude/rules/ui-components.md), then re-run.');
  process.exit(1);
}
console.log(
  `check-design-sync-previews: ${previews.size} previews cover ${components.length} components`
);
