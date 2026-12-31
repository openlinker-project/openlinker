/**
 * Syntax restrictions for every `apps/web/src` file. Named so the `shared/ui`
 * i18n override can extend the list instead of replacing it: a later override's
 * `no-restricted-syntax` replaces an earlier one wholesale, which would silently
 * drop the ADR-046 and #702 bans there.
 */
const HARDCODED_JSX_CHILD_MESSAGE =
  'Hardcoded user-facing text in a JSX child. Read it from the feature copy file (`*.copy.ts`, English and Polish) - see docs/frontend-architecture.md, Internationalization.';

// #3867: an API error reaches the operator through describeApiError, which
// picks the copy by the error's code in the active language (ADR-081). The
// server's own `message` is English developer text and is never rendered.
// Applied to source files outside shared/api (tests and the resolver itself
// read `.message` legitimately).
const API_ERROR_MESSAGE_RENDER =
  'Render an API error with describeApiError(error, namespace) from shared/api/describe-api-error (ADR-081, #3867), never its English `.message`. Form field errors, copy objects and non-API errors are allowed; any other legitimate read needs an eslint-disable with its reason.';
const API_ERROR_MESSAGE_SYNTAX = [
  {
    // query.error.message / mutation.error.message - but not a form field's
    // fieldState.error.message or a copy object's `error.message` section.
    selector:
      "MemberExpression[property.name='message'][object.type='MemberExpression'][object.property.name='error']:not([object.object.name=/^fieldState$|[Cc]opy$|COPY$|^messages$/]):not([object.object.object.name=/[Cc]opy$|COPY$/])",
    message: API_ERROR_MESSAGE_RENDER,
  },
  {
    // error.message / err.message / saveError.message ... A form's
    // fieldError / fieldErrors entries are validation copy, not API errors.
    selector: "MemberExpression[property.name='message'][object.name=/^(err|error|cause)$|^(?!field)\\w+Error$/]",
    message: API_ERROR_MESSAGE_RENDER,
  },
];

const WEB_RESTRICTED_SYNTAX = [
  {
    selector: "Identifier[name='WebPlugin']",
    message:
      '`WebPlugin` was unified into `OpenLinkerPlugin` (#702). Import `OpenLinkerPlugin` from `shared/plugins`.',
  },
  {
    selector: "Identifier[name='PlatformPlugin']",
    message:
      '`PlatformPlugin` was unified into `OpenLinkerPlugin` (#702). For the runtime view returned by `usePlatform()`, import `Platform` from `shared/plugins`.',
  },
  {
    selector: "Identifier[name='IN_TREE_PLUGINS']",
    message:
      '`IN_TREE_PLUGINS` was merged into the single `plugins` array (#702). Import `plugins` from `apps/web/src/plugins`.',
  },
  {
    // ADR-046: `shared/ui/rich-text-view.tsx` is the ONLY sanctioned
    // `dangerouslySetInnerHTML` in the app - it sanitizes with DOMPurify
    // first and carries the reasoning. Anywhere else, render through
    // `<RichTextView>` instead of re-deriving the safety argument.
    // `eslint-plugin-react` is not installed, so this is expressed as a
    // syntax restriction rather than `react/no-danger`.
    selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
    message:
      'dangerouslySetInnerHTML is restricted. Render stored HTML through the RichTextView primitive (shared/ui/rich-text-view.tsx), which sanitizes with DOMPurify - see ADR-046.',
  },
  {
    // The same hole, reached without JSX. A selector that only matches
    // the JSX attribute leaves `el.innerHTML = untrusted` and
    // `insertAdjacentHTML` completely unrestricted, which is the more
    // likely shape in an imperative helper or a test utility.
    selector:
      "AssignmentExpression[left.type='MemberExpression'][left.property.name=/^(innerHTML|outerHTML)$/]",
    message:
      'Assigning innerHTML/outerHTML is restricted. Render stored HTML through the RichTextView primitive (shared/ui/rich-text-view.tsx) - see ADR-046.',
  },
  {
    selector: "CallExpression[callee.property.name='insertAdjacentHTML']",
    message:
      'insertAdjacentHTML is restricted. Render stored HTML through the RichTextView primitive (shared/ui/rich-text-view.tsx) - see ADR-046.',
  },
];

module.exports = {
  parser: '@typescript-eslint/parser',
  parserOptions: {
    project: ['./tsconfig.eslint.json'],
    tsconfigRootDir: __dirname,
    sourceType: 'module',
  },
  plugins: ['@typescript-eslint/eslint-plugin', 'eslint-comments'],
  extends: [
    'plugin:@typescript-eslint/recommended',
    'plugin:@typescript-eslint/recommended-requiring-type-checking',
    'prettier',
  ],
  root: true,
  env: {
    node: true,
    jest: true,
  },
  ignorePatterns: ['.eslintrc.js', 'dist', 'node_modules', 'coverage', '**/*.d.ts'],
  rules: {
    '@typescript-eslint/no-explicit-any': 'error',
    '@typescript-eslint/explicit-function-return-type': 'warn',
    '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    'no-console': ['warn', { allow: ['warn', 'error'] }],
    '@typescript-eslint/explicit-module-boundary-types': 'off',
    // #598: enforce `import type { Foo }` for type-only imports so workspace
    // packages don't accidentally pull a value-import dependency into the
    // module graph when only the type is needed. Mixed value/type imports
    // contributed to the #337 runtime cycle the listings barrel split was
    // meant to fix; this rule is the structural guard against re-introducing
    // that class of bug as new bounded contexts land.
    '@typescript-eslint/consistent-type-imports': [
      'error',
      {
        prefer: 'type-imports',
        fixStyle: 'separate-type-imports',
        disallowTypeAnnotations: true,
      },
    ],
    '@typescript-eslint/no-import-type-side-effects': 'error',
    // #669: every `eslint-disable*` directive must carry an inline reason
    // describing why the disable is justified. CLAUDE.md § Code Quality Rules:
    // "No `// eslint-disable` without a specific reason in the same comment".
    // Syntax expected by the rule: `// eslint-disable-next-line rule -- reason`.
    // Pairs with `no-aggregating-enable` so blanket re-enables can't sneak
    // around the per-directive justification. `no-unused-disable` is
    // intentionally NOT enabled here - that cleanup is a separate sweep.
    'eslint-comments/require-description': ['error', { ignore: [] }],
    'eslint-comments/no-aggregating-enable': 'error',
    // Discourage deep relative imports - prefer path aliases for cross-layer/cross-package imports
    // Note: Infrastructure/persistence layers use relative imports to avoid runtime ERR_PACKAGE_PATH_NOT_EXPORTED errors
    // These warnings are acceptable for now - consider path aliases when refactoring
    'no-restricted-imports': [
      'warn',
      {
        patterns: [
          {
            group: [
              '../../domain/*',
              '../../infrastructure/*',
              '../../../domain/*',
              '../../../infrastructure/*',
            ],
            message:
              'Use path aliases (@openlinker/*) for cross-layer imports instead of deep relative paths. Exception: infrastructure/persistence layers may use relative imports to avoid runtime errors.',
          },
        ],
      },
    ],
  },
  overrides: [
    {
      files: ['apps/web/**/*.{ts,tsx}'],
      env: {
        browser: true,
      },
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
      rules: {
        '@typescript-eslint/no-redundant-type-constituents': 'off',
        '@typescript-eslint/no-unsafe-argument': 'off',
        '@typescript-eslint/no-unsafe-assignment': 'off',
        '@typescript-eslint/no-unsafe-call': 'off',
        '@typescript-eslint/no-unsafe-member-access': 'off',
        '@typescript-eslint/no-unsafe-return': 'off',
        '@typescript-eslint/require-await': 'off',
      },
    },
    {
      // @openlinker/ui (#4436): the design system the app is built from. Same
      // browser/JSX setup and the same syntax restrictions as the app's own
      // code, and it may not reach back into the app - the dependency points
      // from apps/web to the package, never the other way.
      files: ['libs/ui/**/*.{ts,tsx}'],
      env: {
        browser: true,
      },
      parserOptions: {
        ecmaFeatures: {
          jsx: true,
        },
      },
      rules: {
        '@typescript-eslint/no-redundant-type-constituents': 'off',
        '@typescript-eslint/no-unsafe-argument': 'off',
        '@typescript-eslint/no-unsafe-assignment': 'off',
        '@typescript-eslint/no-unsafe-call': 'off',
        '@typescript-eslint/no-unsafe-member-access': 'off',
        '@typescript-eslint/no-unsafe-return': 'off',
        '@typescript-eslint/require-await': 'off',
        'no-restricted-syntax': ['error', ...WEB_RESTRICTED_SYNTAX],
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['**/apps/web/**', '@openlinker/web', '@openlinker/web/*'],
                message: '@openlinker/ui must not import from the app. Take what the component needs as a prop, or move the helper into the package.',
              },
            ],
          },
        ],
      },
    },
    {
      // Layer boundary: shared/ must not import from higher layers.
      // Exception: shared/auth/ is exempt from the fetch restriction (see override below).
      files: ['apps/web/src/shared/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['**/features/**', '**/pages/**', '**/app/**', '**/plugins/**'],
                message: 'Shared modules must not import feature, page, app, or plugin modules.',
              },
              {
                // #607: shared/ must stay domain-agnostic — no marketplace-named
                // imports. Pairs with the `**/features/**` rule above:
                //   - `features/**` catches the cross-layer case
                //     (shared/ importing from features/{platform}/).
                //   - this rule catches the intra-shared case (someone
                //     reintroducing a `shared/lib/allegro-error-mapping.ts`
                //     and importing it from another shared/ file).
                //
                // The globs DO also match npm packages with these tokens in
                // their names (e.g. a hypothetical `@shopify/polaris` import).
                // That's deliberate: any marketplace-shaped behaviour belongs
                // in `features/{platform}/`, not in `shared/`. If a legitimate
                // npm-package import ever needs to land here, the rule should
                // be revisited rather than disabled per-line — domain
                // agnosticism is the whole point of `shared/`.
                group: [
                  '**/*allegro*',
                  '**/*prestashop*',
                  '**/*shopify*',
                  '**/*ebay*',
                  '**/*amazon*',
                ],
                message:
                  'shared/ must stay domain-agnostic — no marketplace-named imports. Move the marketplace bit into features/{platform}/ and pass it into the shared primitive as a prop or callback (#607).',
              },
            ],
          },
        ],
        'no-restricted-globals': [
          'error',
          {
            name: 'fetch',
            message: 'Use API client modules from shared/api instead of raw fetch().',
          },
        ],
      },
    },
    {
      // `shared/plugins/` is the FE plugin-contract surface (#578/#579, #702).
      // The unified `OpenLinkerPlugin` shape necessarily references types that
      // live in `app/` and `features/`:
      //   - `Connection`, `EditConnectionFormValues` — platform-side bag shapes (#578/#579)
      //   - `GroupRoleGate` — declarative role gate on `NavContribution` (#610,
      //     narrowed from `Role` by #3107's review). REPLACES the `Role` pinhole
      //     rather than joining it: `merge-nav-contributions.ts` honours only
      //     `'admin'`, so a plugin declaring any other role got a gate that
      //     silently showed the contribution to everyone. Keeping `Role`
      //     importable here would leave that fail-open declaration expressible.
      //   - `ApiRequest`, `PluginApiNamespaces` — build-side `apiNamespaces` factory (#604/#605)
      //   - `CreateOfferRequest` — `OfferCreationWizardProps.initialValues` (#608)
      //   - `InvoiceRecord` — `invoiceDetailSection` / `invoiceCorrectionFlow` slot props (#1240)
      //   - `CorrectionSuggestedLine` — `InvoiceCorrectionFlowProps.suggestedLines`, the
      //     return page's pre-fill for the shared `CorrectionLineGrid` (#3090)
      //   - `IssueInvoiceOptions` — `InvoiceIssueOptionsProps.value` (DEF-20), the
      //     per-issue options a provider plugin collects and the host sends.
      //   - `Shipment` — `shipmentDetailsSection` slot props (#4326), the carrier-specific
      //     facts a shipping plugin renders on the order's label card.
      // Each is a deliberate pinhole. Hoisting all of them into `shared/types/`
      // would invert the dependency direction and inflate `shared/` with
      // feature-private surface — keeping the exemption narrow + explicit
      // documents which seams plugins observably depend on.
      files: ['apps/web/src/shared/plugins/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['**/features/**', '**/pages/**', '**/app/**'],
                importNamePattern:
                  '^(?!Connection$|EditConnectionFormValues$|GroupRoleGate$|ApiRequest$|PluginApiNamespaces$|CreateOfferRequest$|InvoiceRecord$|CorrectionSuggestedLine$|IssueInvoiceOptions$|Shipment$).+',
                message:
                  'shared/plugins/ may only type-import a narrow set of contract surface types (Connection, EditConnectionFormValues, GroupRoleGate, ApiRequest, PluginApiNamespaces, CreateOfferRequest, InvoiceRecord, CorrectionSuggestedLine, IssueInvoiceOptions, Shipment) from features/app. All other feature/app imports remain banned.',
              },
            ],
          },
        ],
      },
    },
    {
      files: ['apps/web/src/features/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['**/pages/**', '**/plugins/**'],
                message: 'Feature modules must not import page or plugin modules.',
              },
              {
                group: ['@radix-ui/*', '@tanstack/react-table', '@tanstack/react-virtual', 'cmdk', '@tiptap/*', 'dompurify'],
                message:
                  'Headless UI libraries are wrapped by primitives in shared/ui/. Import the project primitive (e.g. Dialog, DataTable, CommandPalette) instead of the library directly.',
              },
              {
                // Cross-feature imports must target the feature's public barrel
                // (`features/<name>`), not its internals (#609).
                //
                // The `ignore` matcher used by `no-restricted-imports` does
                // NOT support brace expansion — each slug/part combination
                // is listed explicitly. `**/<slug>/<part>/**` matches across
                // any relative depth (`allowRelativePaths: true`); same-
                // feature `../<part>/<file>` does NOT match because there is
                // no `<slug>` segment.
                //
                // Adding a new cross-imported feature: extend the slug list
                // below and update docs/frontend-architecture.md.
                group: [
                  '**/adapters/api/**',
                  '**/adapters/hooks/**',
                  '**/adapters/components/**',
                  '**/adapters/lib/**',
                  '**/adapters/types/**',
                  '**/allegro/api/**',
                  '**/allegro/hooks/**',
                  '**/allegro/components/**',
                  '**/allegro/lib/**',
                  '**/allegro/types/**',
                  // Added on the #2191 tech-review pass — `features/analytics`
                  // gained a public barrel (top-products view-model helpers,
                  // types) that the ChannelCell/ProductSalesTable slice
                  // consumes cross-feature.
                  '**/analytics/api/**',
                  '**/analytics/hooks/**',
                  '**/analytics/components/**',
                  '**/analytics/lib/**',
                  '**/analytics/types/**',
                  // #2364 — `features/automation` (SINGULAR) serves the
                  // `/automations` route (plural). The slug must match the
                  // vocabulary-gate scan root in
                  // `scripts/check-ui-vocabulary.mjs`; a silent singular/plural
                  // drift makes that gate skip the folder it was written for.
                  '**/automation/api/**',
                  '**/automation/hooks/**',
                  '**/automation/components/**',
                  '**/automation/lib/**',
                  '**/automation/types/**',
                  // #2413 — `features/bench` is the pack-bench identity
                  // surface. Registered here at the same time as the folder and
                  // as the vocabulary-gate scan root in
                  // `scripts/check-ui-vocabulary.mjs`, so the slug cannot drift
                  // between the two.
                  '**/bench/api/**',
                  '**/bench/hooks/**',
                  '**/bench/components/**',
                  '**/bench/lib/**',
                  '**/bench/types/**',
                  '**/buyer-data/api/**',
                  '**/buyer-data/hooks/**',
                  '**/buyer-data/components/**',
                  '**/buyer-data/lib/**',
                  '**/buyer-data/types/**',
                  '**/login-page-settings/api/**',
                  '**/login-page-settings/hooks/**',
                  '**/login-page-settings/components/**',
                  '**/login-page-settings/lib/**',
                  '**/login-page-settings/types/**',
                  // Added in #1938 review, when `features/demo` reached into
                  // `../../auth/hooks/`. Enumerated in full like every other
                  // slug; note that `pages/auth/*` and `app/api/api-client.ts`
                  // still deep-import `auth/components/` and `auth/api/` — this
                  // override is features-scoped and does not cover them, which
                  // matches how every other feature is consumed from app/pages.
                  '**/auth/api/**',
                  '**/auth/hooks/**',
                  '**/auth/components/**',
                  '**/auth/lib/**',
                  '**/auth/types/**',
                  '**/connections/api/**',
                  '**/connections/hooks/**',
                  '**/connections/components/**',
                  '**/connections/lib/**',
                  '**/connections/types/**',
                  '**/content/api/**',
                  '**/content/hooks/**',
                  '**/content/components/**',
                  '**/content/lib/**',
                  '**/content/types/**',
                  '**/customers/api/**',
                  '**/customers/hooks/**',
                  '**/customers/components/**',
                  '**/customers/lib/**',
                  '**/customers/types/**',
                  '**/fulfillment-authority/api/**',
                  '**/fulfillment-authority/hooks/**',
                  '**/fulfillment-authority/components/**',
                  '**/fulfillment-authority/lib/**',
                  '**/fulfillment-authority/types/**',
                  '**/fulfillment/api/**',
                  '**/fulfillment/hooks/**',
                  '**/fulfillment/components/**',
                  '**/fulfillment/lib/**',
                  '**/fulfillment/types/**',
                  '**/inventory/api/**',
                  '**/inventory/hooks/**',
                  '**/inventory/components/**',
                  '**/inventory/lib/**',
                  '**/inventory/types/**',
                  '**/invoicing/api/**',
                  '**/invoicing/hooks/**',
                  '**/invoicing/components/**',
                  '**/invoicing/lib/**',
                  '**/invoicing/types/**',
                  '**/listings/api/**',
                  '**/listings/hooks/**',
                  '**/listings/components/**',
                  '**/listings/lib/**',
                  '**/listings/types/**',
                  '**/mappings/api/**',
                  '**/mappings/hooks/**',
                  '**/mappings/components/**',
                  '**/mappings/lib/**',
                  '**/mappings/types/**',
                  '**/mcp-tokens/api/**',
                  '**/mcp-tokens/hooks/**',
                  '**/mcp-tokens/components/**',
                  '**/mcp-tokens/lib/**',
                  '**/mcp-tokens/types/**',
                  // Added in #2150 review — `features/orders` became a
                  // cross-imported barrel (`OrderIdentityCell`,
                  // `formatOrderRef`) but was missing from this slug list.
                  '**/orders/api/**',
                  '**/orders/hooks/**',
                  '**/orders/components/**',
                  '**/orders/lib/**',
                  '**/orders/types/**',
                  // #3147 review — `features/price-changes` ships a public
                  // barrel consumed by `features/listings` (the tab badge)
                  // and by the queue table's own page; new slug goes into
                  // BOTH pattern groups per docs/frontend-architecture.md
                  // § Feature Public Surface.
                  '**/price-changes/api/**',
                  '**/price-changes/hooks/**',
                  '**/price-changes/components/**',
                  '**/price-changes/lib/**',
                  '**/price-changes/types/**',
                  '**/products/api/**',
                  '**/products/hooks/**',
                  '**/products/components/**',
                  '**/products/lib/**',
                  '**/products/types/**',
                  '**/returns/api/**',
                  '**/returns/hooks/**',
                  '**/returns/components/**',
                  '**/returns/lib/**',
                  '**/returns/types/**',
                  // `features/oms` joins both groups with its first cross-feature
                  // surface (#3226 review): the sourcing-rules stack ships an
                  // api/hooks/components/lib/types slice, and an unregistered
                  // slug makes the deep-import ban fail OPEN for it —
                  // `docs/frontend-architecture.md` § Feature Public Surface
                  // says the matcher enumerates every `<slug>/<part>` pair
                  // explicitly, so a missing one is silently unguarded.
                  '**/oms/api/**',
                  '**/oms/hooks/**',
                  '**/oms/components/**',
                  '**/oms/lib/**',
                  '**/oms/types/**',
                  // #3457 — the packing onboarding wizard. `oms-onboarding` is its
                  // own slug: `**/oms/**` above does not match it.
                  '**/oms-onboarding/api/**',
                  '**/oms-onboarding/hooks/**',
                  '**/oms-onboarding/components/**',
                  '**/oms-onboarding/lib/**',
                  '**/oms-onboarding/types/**',
                  // Added on the #2761 tech-review pass — `features/orders`
                  // imports `resolveSalesDocumentReasonCopy` /
                  // `SalesDocumentReasonTone` from `features/sales-documents`'
                  // public barrel; new slug goes into BOTH pattern groups.
                  '**/sales-documents/api/**',
                  '**/sales-documents/hooks/**',
                  '**/sales-documents/components/**',
                  '**/sales-documents/lib/**',
                  '**/sales-documents/types/**',
                  '**/sales-spaces/api/**',
                  '**/sales-spaces/hooks/**',
                  '**/sales-spaces/components/**',
                  '**/sales-spaces/lib/**',
                  '**/sales-spaces/types/**',
                  '**/shipments/api/**',
                  '**/shipments/hooks/**',
                  '**/shipments/components/**',
                  '**/shipments/lib/**',
                  '**/shipments/types/**',
                  '**/sync-jobs/api/**',
                  '**/sync-jobs/hooks/**',
                  '**/sync-jobs/components/**',
                  '**/sync-jobs/lib/**',
                  '**/sync-jobs/types/**',
                ],
                message:
                  "Cross-feature imports must target the feature's public barrel (`features/<name>`), not its internals. See docs/frontend-architecture.md § Feature public surface.",
              },
            ],
          },
        ],
        'no-restricted-globals': [
          'error',
          {
            name: 'fetch',
            message: 'Use API client modules from shared/api instead of raw fetch().',
          },
        ],
      },
    },
    {
      // Session adapter is low-level auth infra that the API client itself depends on —
      // it must use raw fetch() and is exempt from the no-restricted-globals rule.
      files: ['apps/web/src/shared/auth/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-globals': 'off',
      },
    },
    {
      // The captureMarketingLanding marketing-landing capture posts directly
      // to PostHog's own ingestion host, not our API — it must bypass the
      // app's authenticated API client entirely and is exempt from the
      // no-restricted-globals rule.
      files: ['apps/web/src/features/demo/lib/capture-marketing-landing.ts'],
      rules: {
        'no-restricted-globals': 'off',
      },
    },
    {
      files: ['apps/web/src/pages/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['**/app/**', '**/plugins/**'],
                message: 'Page modules must not import app or plugin modules.',
              },
              {
                group: ['@radix-ui/*', '@tanstack/react-table', '@tanstack/react-virtual', 'cmdk', '@tiptap/*', 'dompurify'],
                message:
                  'Headless UI libraries are wrapped by primitives in shared/ui/. Import the project primitive (e.g. Dialog, DataTable, CommandPalette) instead of the library directly.',
              },
            ],
          },
        ],
        'no-restricted-globals': [
          'error',
          {
            name: 'fetch',
            message: 'Use API client modules from shared/api instead of raw fetch().',
          },
        ],
      },
    },
    {
      // Same rule for app/ — TooltipProvider etc. must come from shared/ui wrappers.
      files: ['apps/web/src/app/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: ['@radix-ui/*', '@tanstack/react-table', '@tanstack/react-virtual', 'cmdk', '@tiptap/*', 'dompurify'],
                message:
                  'Headless UI libraries are wrapped by primitives in shared/ui/. Import the project primitive instead of the library directly.',
              },
            ],
          },
        ],
      },
    },
    {
      // Design-book stories (#4436): each export is a CSF render fixture whose
      // return type is JSX by construction. Annotating dozens of them adds noise
      // and catches nothing; the rule stays on for every component file.
      files: ['libs/ui/src/**/*.stories.tsx'],
      rules: {
        '@typescript-eslint/explicit-function-return-type': 'off',
      },
    },
    {
      // Route modules (#606): mechanical one-export files whose only function
      // is the inline `lazy: async () => { const { X } = await import('...');
      // return { Component: X }; }` arrow. Annotating each with an explicit
      // `Promise<{ Component: ComponentType }>` is uniform busywork that adds
      // noise without catching real bugs — the structural return shape is
      // already constrained by React Router's `RouteObject.lazy` type. Turn
      // the rule off for these files specifically; the canonical rule stays
      // on everywhere else.
      files: ['apps/web/src/app/routes/*.route.tsx', 'apps/web/src/plugins/**/*.route.tsx'],
      rules: {
        '@typescript-eslint/explicit-function-return-type': 'off',
      },
    },
    {
      // Plugin boundary (#604): plugins compose pages/features/shared and may
      // reference the public type seam at `app/api/api-client` only. Importing
      // any other `app/` path would couple plugins to host internals (router,
      // layouts, app-shell) and defeat the seam introduced for OSS plugin
      // contribution. Enumerated explicitly because the `ignore`-style glob
      // negation we'd normally use ('**/app/**', '!**/app/api/api-client') is
      // unreliable across `ignore` versions; an explicit list is shorter than
      // arguing about it and reads honestly in the diff.
      files: ['apps/web/src/plugins/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: [
                  '**/app/router*',
                  '**/app/app',
                  '**/app/app.tsx',
                  '**/app/layouts/**',
                  '**/app/routes/**',
                  '**/app/hooks/**',
                  '**/app/providers/**',
                  '**/app/api/api-client-provider*',
                ],
                message:
                  'Plugin modules must not import host internals (router, routes, layouts, hooks, providers, the API client provider hook). The public surface plugins may consume is app/api/api-client (types) and app/app-shell (NavGroup types) — anything else couples plugins to host implementation.',
              },
              {
                group: ['@radix-ui/*', '@tanstack/react-table', '@tanstack/react-virtual', 'cmdk', '@tiptap/*', 'dompurify'],
                message:
                  'Headless UI libraries are wrapped by primitives in shared/ui/. Import the project primitive instead of the library directly.',
              },
              {
                // Plugins consume feature publics through the per-feature
                // barrel only — same shape as the cross-feature ban inside
                // features/ (#609). Brace-expansion is unsupported by the
                // matcher; each slug/part is enumerated below.
                group: [
                  '**/adapters/api/**',
                  '**/adapters/hooks/**',
                  '**/adapters/components/**',
                  '**/adapters/lib/**',
                  '**/adapters/types/**',
                  '**/allegro/api/**',
                  '**/allegro/hooks/**',
                  '**/allegro/components/**',
                  '**/allegro/lib/**',
                  '**/allegro/types/**',
                  // Added on the #2191 tech-review pass, mirroring the
                  // features/ group above — new slug goes into BOTH groups.
                  '**/analytics/api/**',
                  '**/analytics/hooks/**',
                  '**/analytics/components/**',
                  '**/analytics/lib/**',
                  '**/analytics/types/**',
                  // #2364 — `features/automation` (SINGULAR) serves the
                  // `/automations` route (plural). The slug must match the
                  // vocabulary-gate scan root in
                  // `scripts/check-ui-vocabulary.mjs`; a silent singular/plural
                  // drift makes that gate skip the folder it was written for.
                  '**/automation/api/**',
                  '**/automation/hooks/**',
                  '**/automation/components/**',
                  '**/automation/lib/**',
                  '**/automation/types/**',
                  // #2413 — `features/bench` is the pack-bench identity
                  // surface. Registered here at the same time as the folder and
                  // as the vocabulary-gate scan root in
                  // `scripts/check-ui-vocabulary.mjs`, so the slug cannot drift
                  // between the two.
                  '**/bench/api/**',
                  '**/bench/hooks/**',
                  '**/bench/components/**',
                  '**/bench/lib/**',
                  '**/bench/types/**',
                  '**/buyer-data/api/**',
                  '**/buyer-data/hooks/**',
                  '**/buyer-data/components/**',
                  '**/buyer-data/lib/**',
                  '**/buyer-data/types/**',
                  '**/login-page-settings/api/**',
                  '**/login-page-settings/hooks/**',
                  '**/login-page-settings/components/**',
                  '**/login-page-settings/lib/**',
                  '**/login-page-settings/types/**',
                  // #1938 review — `features/auth` gained a barrel; a new slug
                  // goes into BOTH pattern groups per
                  // docs/frontend-architecture.md § Feature Public Surface,
                  // even though no plugin imports auth today.
                  '**/auth/api/**',
                  '**/auth/hooks/**',
                  '**/auth/components/**',
                  '**/auth/lib/**',
                  '**/auth/types/**',
                  '**/connections/api/**',
                  '**/connections/hooks/**',
                  '**/connections/components/**',
                  '**/connections/lib/**',
                  '**/connections/types/**',
                  '**/content/api/**',
                  '**/content/hooks/**',
                  '**/content/components/**',
                  '**/content/lib/**',
                  '**/content/types/**',
                  '**/customers/api/**',
                  '**/customers/hooks/**',
                  '**/customers/components/**',
                  '**/customers/lib/**',
                  '**/customers/types/**',
                  '**/fulfillment-authority/api/**',
                  '**/fulfillment-authority/hooks/**',
                  '**/fulfillment-authority/components/**',
                  '**/fulfillment-authority/lib/**',
                  '**/fulfillment-authority/types/**',
                  '**/fulfillment/api/**',
                  '**/fulfillment/hooks/**',
                  '**/fulfillment/components/**',
                  '**/fulfillment/lib/**',
                  '**/fulfillment/types/**',
                  '**/inventory/api/**',
                  '**/inventory/hooks/**',
                  '**/inventory/components/**',
                  '**/inventory/lib/**',
                  '**/inventory/types/**',
                  '**/invoicing/api/**',
                  '**/invoicing/hooks/**',
                  '**/invoicing/components/**',
                  '**/invoicing/lib/**',
                  '**/invoicing/types/**',
                  '**/listings/api/**',
                  '**/listings/hooks/**',
                  '**/listings/components/**',
                  '**/listings/lib/**',
                  '**/listings/types/**',
                  '**/mappings/api/**',
                  '**/mappings/hooks/**',
                  '**/mappings/components/**',
                  '**/mappings/lib/**',
                  '**/mappings/types/**',
                  '**/mcp-tokens/api/**',
                  '**/mcp-tokens/hooks/**',
                  '**/mcp-tokens/components/**',
                  '**/mcp-tokens/lib/**',
                  '**/mcp-tokens/types/**',
                  // Added in #2150 review — `features/orders` became a
                  // cross-imported barrel (`OrderIdentityCell`,
                  // `formatOrderRef`) but was missing from this slug list.
                  '**/orders/api/**',
                  '**/orders/hooks/**',
                  '**/orders/components/**',
                  '**/orders/lib/**',
                  '**/orders/types/**',
                  // #3147 review — `features/price-changes` ships a public
                  // barrel consumed by `features/listings` (the tab badge)
                  // and by the queue table's own page; new slug goes into
                  // BOTH pattern groups per docs/frontend-architecture.md
                  // § Feature Public Surface.
                  '**/price-changes/api/**',
                  '**/price-changes/hooks/**',
                  '**/price-changes/components/**',
                  '**/price-changes/lib/**',
                  '**/price-changes/types/**',
                  '**/products/api/**',
                  '**/products/hooks/**',
                  '**/products/components/**',
                  '**/products/lib/**',
                  '**/products/types/**',
                  '**/returns/api/**',
                  '**/returns/hooks/**',
                  '**/returns/components/**',
                  '**/returns/lib/**',
                  '**/returns/types/**',
                  // `features/oms` joins both groups with its first cross-feature
                  // surface (#3226 review): the sourcing-rules stack ships an
                  // api/hooks/components/lib/types slice, and an unregistered
                  // slug makes the deep-import ban fail OPEN for it —
                  // `docs/frontend-architecture.md` § Feature Public Surface
                  // says the matcher enumerates every `<slug>/<part>` pair
                  // explicitly, so a missing one is silently unguarded.
                  '**/oms/api/**',
                  '**/oms/hooks/**',
                  '**/oms/components/**',
                  '**/oms/lib/**',
                  '**/oms/types/**',
                  // #3457 — the packing onboarding wizard. `oms-onboarding` is its
                  // own slug: `**/oms/**` above does not match it.
                  '**/oms-onboarding/api/**',
                  '**/oms-onboarding/hooks/**',
                  '**/oms-onboarding/components/**',
                  '**/oms-onboarding/lib/**',
                  '**/oms-onboarding/types/**',
                  // Added on the #2761 tech-review pass — `features/orders`
                  // reaches `features/sales-documents`' public barrel
                  // (`resolveSalesDocumentReasonCopy`, `SalesDocumentReasonTone`),
                  // mirroring the features/ group below — new slug goes into
                  // BOTH groups.
                  '**/sales-documents/api/**',
                  '**/sales-documents/hooks/**',
                  '**/sales-documents/components/**',
                  '**/sales-documents/lib/**',
                  '**/sales-documents/types/**',
                  '**/sales-spaces/api/**',
                  '**/sales-spaces/hooks/**',
                  '**/sales-spaces/components/**',
                  '**/sales-spaces/lib/**',
                  '**/sales-spaces/types/**',
                  '**/shipments/api/**',
                  '**/shipments/hooks/**',
                  '**/shipments/components/**',
                  '**/shipments/lib/**',
                  '**/shipments/types/**',
                  '**/sync-jobs/api/**',
                  '**/sync-jobs/hooks/**',
                  '**/sync-jobs/components/**',
                  '**/sync-jobs/lib/**',
                  '**/sync-jobs/types/**',
                ],
                message:
                  'Plugins must import features through the public barrel (`features/<name>`), not its internals. See docs/frontend-architecture.md § Feature public surface.',
              },
            ],
          },
        ],
        'no-restricted-globals': [
          'error',
          {
            name: 'fetch',
            message: 'Use API client modules from shared/api instead of raw fetch().',
          },
        ],
      },
    },
    {
      files: ['**/*.spec.ts', '**/*.test.ts'],
      rules: {
        '@typescript-eslint/unbound-method': 'off',
        // Allow unsafe arguments in toThrow() calls - Jest's type definitions are strict
        // Exception classes extending Error should be valid, but TypeScript infers them as 'any'
        '@typescript-eslint/no-unsafe-argument': 'off',
        // Allow unsafe assignments in test files - Jest matchers like expect.objectContaining() return 'any'
        '@typescript-eslint/no-unsafe-assignment': 'off',
      },
    },
    {
      files: ['**/*.spec.tsx', '**/*.test.tsx'],
      env: {
        browser: true,
      },
      rules: {
        '@typescript-eslint/unbound-method': 'off',
        '@typescript-eslint/no-unsafe-argument': 'off',
        '@typescript-eslint/no-unsafe-assignment': 'off',
      },
    },
    {
      // Infrastructure/persistence layers use relative imports to avoid runtime ERR_PACKAGE_PATH_NOT_EXPORTED errors
      // These are intentional and necessary for proper module resolution at runtime
      files: [
        '**/infrastructure/**/*.ts',
        '**/persistence/**/*.ts',
        '**/application/**/*.ts', // Application layer also uses relative imports for domain
      ],
      rules: {
        'no-restricted-imports': 'off',
      },
    },
    {
      // #1810 — every plugin HTTP client goes through the connection-bound
      // transport (`HostServices.http`) instead of raw `fetch()`, so a
      // connection's `config.rateLimit` can't be silently bypassed. PrestaShop
      // is the reference adopter (closes #1772); each remaining client is
      // added to this glob as it migrates (#1810 Phase 5, tracked in #1956).
      // Genuine OAuth-token endpoints are exempted per-line, never file-level.
      // Enforced alongside `scripts/check-outbound-http.mjs` (`check:invariants`).
      files: [
        'libs/integrations/prestashop/**/*.ts',
        'libs/integrations/allegro/**/*.ts',
        'libs/integrations/dhl-parcel/**/*.ts',
        'libs/integrations/dpd-polska/**/*.ts',
        'libs/integrations/erli/**/*.ts',
        'libs/integrations/fx/**/*.ts',
        'libs/integrations/infakt/**/*.ts',
        'libs/integrations/fakturownia/**/*.ts',
        'libs/integrations/inpost/**/*.ts',
        'libs/integrations/inpost-vonhalsky/**/*.ts',
        'libs/integrations/ksef/**/*.ts',
        'libs/integrations/subiekt/**/*.ts',
        'libs/integrations/subiekt-nexo/**/*.ts',
        'libs/integrations/woocommerce/**/*.ts',
        'libs/integrations/shoper/**/*.ts',
        'libs/integrations/amazon/**/*.ts',
        'libs/integrations/shopify/**/*.ts',
        'libs/integrations/furgonetka/**/*.ts',
        // #2390 / ADR-055: `libs/oms` ships no HTTP client by design — the
        // OL-OMS answers from OpenLinker's own tables. Banned here (and
        // scanned by scripts/check-outbound-http.mjs) so that stays enforced.
        'libs/oms/**/*.ts',
      ],
      excludedFiles: ['**/*.spec.ts', '**/*.int-spec.ts'],
      rules: {
        'no-restricted-globals': [
          'error',
          {
            name: 'fetch',
            message:
              'Use the connection-bound transport from HostServices.http — bare fetch() bypasses per-connection rate limiting (#1810).',
          },
        ],
      },
    },
    {
      // FE platformType is an opaque string post-#578/#579. Literal-equality
      // dispatch (`connection.platformType === 'allegro'`, etc.) is forbidden
      // outside the in-tree plugin packages — use `usePlugin()` / `usePlugins()`
      // or capability checks (`supportedCapabilities.includes('OfferManager')`)
      // instead. The single legitimate use is inside `apps/web/src/plugins/<name>/`
      // where each plugin keys on its own `platformType` constant.
      //
      // Selector scope: member-access on one side AND a string Literal on the
      // other. Standalone-variable comparisons inside platform-specific helper
      // fns (e.g. `if (platformType !== 'allegro') return null` at the top of
      // `allegro-seller-panel-url.ts`) are NOT caught, and they should not be:
      // those helpers advertise their platform in the filename and fail safe
      // for non-matching inputs.
      files: ['apps/web/src/{features,pages,app}/**/*.{ts,tsx}'],
      excludedFiles: ['apps/web/src/**/*.test.{ts,tsx}', 'apps/web/src/**/*.spec.{ts,tsx}'],
      rules: {
        'no-restricted-syntax': [
          'error',
          {
            selector:
              "BinaryExpression[operator=/^(===|!==)$/][left.property.name='platformType'][right.type='Literal']",
            message:
              "Literal-equality dispatch on platformType is forbidden outside apps/web/src/plugins/. Use usePlatform()/usePlatforms() from shared/plugins, or capability checks (supportedCapabilities.includes('…')). See #578/#579.",
          },
          {
            selector:
              "BinaryExpression[operator=/^(===|!==)$/][right.property.name='platformType'][left.type='Literal']",
            message:
              "Literal-equality dispatch on platformType is forbidden outside apps/web/src/plugins/. Use usePlatform()/usePlatforms() from shared/plugins, or capability checks (supportedCapabilities.includes('…')). See #578/#579.",
          },
          {
            // Optional-chained member access (`conn?.platformType === '…'`) parses
            // as a ChainExpression wrapping the MemberExpression, so the property
            // lives one level deeper at `left.expression.property`. Without these
            // two branches the rule misses the optional-chained form (#893).
            selector:
              "BinaryExpression[operator=/^(===|!==)$/][left.expression.property.name='platformType'][right.type='Literal']",
            message:
              "Literal-equality dispatch on platformType is forbidden outside apps/web/src/plugins/. Use usePlatform()/usePlatforms() from shared/plugins, or capability checks (supportedCapabilities.includes('…')). See #578/#579.",
          },
          {
            selector:
              "BinaryExpression[operator=/^(===|!==)$/][right.expression.property.name='platformType'][left.type='Literal']",
            message:
              "Literal-equality dispatch on platformType is forbidden outside apps/web/src/plugins/. Use usePlatform()/usePlatforms() from shared/plugins, or capability checks (supportedCapabilities.includes('…')). See #578/#579.",
          },
        ],
      },
    },
    {
      // Anti-regression guard (#702): the old `WebPlugin` / `PlatformPlugin` /
      // `IN_TREE_PLUGINS` symbols were collapsed into a single `OpenLinkerPlugin`
      // shape. Banning them as identifiers catches both accidental re-creation
      // (a future PR re-introduces the name) and a half-merged refactor (a
      // call site still references the old name after a partial rename).
      // JSDoc comments are not parsed as identifiers, so historical references
      // in new-file headers (`Renamed from usePlugin`...) are unaffected.
      files: ['apps/web/src/**/*.{ts,tsx}'],
      rules: {
        'no-restricted-syntax': [
          'error',
          ...WEB_RESTRICTED_SYNTAX,
        ],
      },
    },
    {
      // #3867: see API_ERROR_MESSAGE_SYNTAX. Repeats WEB_RESTRICTED_SYNTAX
      // because an override replaces the rule's whole option list.
      files: [
        'apps/web/src/features/**/*.{ts,tsx}',
        'apps/web/src/pages/**/*.{ts,tsx}',
        'apps/web/src/plugins/**/*.{ts,tsx}',
        'apps/web/src/app/**/*.{ts,tsx}',
        'apps/web/src/shared/ui/**/*.{ts,tsx}',
      ],
      excludedFiles: ['**/*.test.{ts,tsx}', '**/test/**'],
      rules: {
        'no-restricted-syntax': ['error', ...WEB_RESTRICTED_SYNTAX, ...API_ERROR_MESSAGE_SYNTAX],
      },
    },

    {
      // #4146 / ADR-086: the release center keeps no state in browser storage.
      // The server owns it (GET /release-state); a rejected cursor write is
      // remembered in module memory only.
      files: ['apps/web/src/features/release-center/**/*.{ts,tsx}'],
      excludedFiles: ['**/*.test.{ts,tsx}'],
      rules: {
        'no-restricted-properties': [
          'error',
          ...['window', 'globalThis'].flatMap((object) =>
            ['localStorage', 'sessionStorage'].map((property) => ({
              object,
              property,
              message: 'The release center must not use browser storage (ADR-086); state comes from GET /release-state.',
            }))
          ),
        ],
        'no-restricted-globals': [
          'error',
          { name: 'localStorage', message: 'The release center must not use browser storage (ADR-086).' },
          { name: 'sessionStorage', message: 'The release center must not use browser storage (ADR-086).' },
        ],
      },
    },

    {
      // #4244 / ADR-086 amendment: message notifications have no server-side source yet, so their content is
      // kept per signed-in user in this browser. Exactly this one file may touch localStorage; every other
      // file of the release center still may not.
      files: ['apps/web/src/features/release-center/lib/notification-store.ts'],
      rules: {
        'no-restricted-properties': 'off',
        'no-restricted-globals': 'off',
      },
    },

    {
      // Port, capability, and port-local type files form the public contract
      // surface plugin adapters implement. They must import cross-context
      // types via the top-level package barrel — never deep sub-paths — so
      // plugin authors can model their imports on the contract without
      // copying brittle internal paths. Importing from an integration
      // package at all would invert the dependency direction (#592). ORM
      // entities are infrastructure detail and must never leak into a port
      // file (#594).
      files: ['libs/core/src/**/domain/ports/**/*.{port,capability,types}.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: [
                  '@openlinker/core/*/domain/**',
                  '@openlinker/core/*/application/**',
                  '@openlinker/core/*/infrastructure/**',
                  '@openlinker/core/*/orm-entities',
                  '@openlinker/core/*/*.tokens',
                  '@openlinker/integrations-*/**',
                ],
                message:
                  "Port and capability files must import cross-context types via the top-level package barrel — e.g. `import { Connection } from '@openlinker/core/identifier-mapping'` — never via deep sub-paths. ORM-entity sub-barrels (`@openlinker/core/*/orm-entities`) are host-only — they must not appear on a port's import list so the contract surface stays framework-neutral (#594). Symbol DI tokens (`@openlinker/core/*/*.tokens`) are re-exported from the top-level context barrel; deep paths are forbidden (#595). Integration-package imports invert the dependency direction.",
              },
            ],
          },
        ],
      },
    },
    {
      // Plugin contract surface: integration packages must consume only the
      // top-level `@openlinker/core/<context>` barrels. Deep-path imports
      // leak unstable internals and break when core refactors its layout
      // (see #591). ORM-entity sub-barrels (`@openlinker/core/*/orm-entities`)
      // are host-only — plugins must never consume them or they'd be
      // coupled to TypeORM (#594). The package.json wildcards were dropped
      // — deep aliases now fail at Node runtime; this rule catches them at
      // lint time.
      // `libs/oms` is a first-party product package, not an integration
      // (ADR-055) — but it is an integration-SHAPED consumer of core and
      // takes the identical top-level-barrel-only contract (#2390).
      files: ['libs/integrations/**/*.ts', 'libs/oms/**/*.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: [
                  '@openlinker/core/*/domain/**',
                  '@openlinker/core/*/application/**',
                  '@openlinker/core/*/infrastructure/**',
                  '@openlinker/core/*/orm-entities',
                  '@openlinker/core/*/*.tokens',
                ],
                message:
                  'Integration packages must import from `@openlinker/core/<context>` top-level barrels — never deep sub-paths, ORM-entity sub-barrels, or `*.tokens` paths. Deep imports leak unstable internals; ORM-entity imports couple the plugin to TypeORM; deep token paths fragment the DI surface. See #591, #594, and #595.',
              },
            ],
          },
        ],
      },
    },
    {
      // Backend host apps (api, worker) — same rule, locked behind us. The
      // package.json wildcards were dropped in #591; deep aliases fail at
      // Node runtime. This rule makes the failure mode "PR fails CI" not
      // "production crash". Scoped to apps/{api,worker} — apps/web is a
      // browser SPA that does not import `@openlinker/core` and has its
      // own layer-boundary `no-restricted-imports` overrides (#604) we
      // must not stomp by matching `apps/**/*.ts` broadly.
      files: ['apps/api/**/*.ts', 'apps/worker/**/*.ts'],
      rules: {
        'no-restricted-imports': [
          'error',
          {
            patterns: [
              {
                group: [
                  '@openlinker/core/*/domain/**',
                  '@openlinker/core/*/application/**',
                  '@openlinker/core/*/infrastructure/**',
                  '@openlinker/core/*/*.tokens',
                ],
                message:
                  'Backend apps must import from `@openlinker/core/<context>` top-level barrels — never deep sub-paths. The package.json wildcards were dropped in #591; deep aliases now fail at Node runtime. Symbol DI tokens are re-exported from the top-level barrel (#595).',
              },
            ],
          },
        ],
      },
    },
    {
      // No hardcoded user-facing text (ADR-081, #3859). Every word an operator
      // reads comes from a locale file in English and Polish. On for every
      // folder since #3891: a new screen cannot add hardcoded text.
      files: [
        'apps/web/src/app/**/*.tsx',
        'apps/web/src/features/**/*.tsx',
        'apps/web/src/pages/**/*.tsx',
        'apps/web/src/plugins/**/*.tsx',
        'apps/web/src/shared/**/*.tsx',
        'libs/ui/src/**/*.tsx',
      ],
      // `pages/dev-ui` is the hidden design-system route (`/dev/ui`): its text
      // describes components to developers and is never shown to an operator.
      excludedFiles: ['**/*.test.tsx', '**/*.stories.tsx', '**/*.copy.ts', 'apps/web/src/pages/dev-ui/**'],
      plugins: ['i18next'],
      rules: {
        'i18next/no-literal-string': [
          'error',
          {
            // Text children only for now: attribute text (aria-label, title,
            // placeholder) is checked once the extraction PRs have moved it,
            // by switching this to `jsx-only` with an attribute list.
            mode: 'jsx-text-only',
            words: {
              // `exclude` replaces the plugin's defaults, so the first four
              // entries restore them; the rest are glyphs and keyboard hints.
              exclude: [
                '[0-9!-/:-@[-`{-~]+',
                '[A-Z_-]+',
                '^&(?:[a-zA-Z]+|#[0-9]+|#x[0-9a-fA-F]+);$',
                /^\p{Emoji}+$/u,
                '⌘K',
                // \u2014 is the em dash glyph used as an empty-value marker.
                '[•↗×⌕ⓘ…\u2014–→←›▼↑↓↵·✓⧉✕🔒☰▸▾⤓‹●+]+',
                'esc',
              ],
            },
          },
        ],
        // `jsx-text-only` skips a string whose parent is not the JSX element
        // itself, so these three child shapes need their own selectors: a
        // string, a template or a ternary branch with letters in it, written
        // straight into JSX children. Attribute and variable text is still not
        // covered (see docs/frontend-architecture.md, Guardrails).
        'no-restricted-syntax': [
          'error',
          ...WEB_RESTRICTED_SYNTAX,
          ...API_ERROR_MESSAGE_SYNTAX,
          {
            selector: "JSXElement > JSXExpressionContainer > Literal[value=/[A-Za-z]{2}/]",
            message: HARDCODED_JSX_CHILD_MESSAGE,
          },
          {
            selector:
              "JSXElement > JSXExpressionContainer > TemplateLiteral > TemplateElement[value.raw=/[A-Za-z]{2}/]",
            message: HARDCODED_JSX_CHILD_MESSAGE,
          },
          {
            selector:
              "JSXElement > JSXExpressionContainer > ConditionalExpression > Literal[value=/[A-Za-z]{2}/]",
            message: HARDCODED_JSX_CHILD_MESSAGE,
          },
          {
            selector:
              "JSXElement > JSXExpressionContainer > LogicalExpression > Literal[value=/[A-Za-z]{2}/]",
            message: HARDCODED_JSX_CHILD_MESSAGE,
          },
        ],
      },
    },
  ],
};
