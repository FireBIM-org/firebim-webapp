/**
 * Import boundaries between the folders in src/ (run with `pnpm check:boundaries`).
 *
 * Pages compose features; features use the shared code; the shared code never reaches back up:
 *
 *   pages  ->  features  ->  components, contexts, hooks  ->  api, lib, utils  ->  config
 *
 * Test files are left out: a test may import whatever it needs to set up the code under test.
 */
/** @type {import('dependency-cruiser').IConfiguration} */
module.exports = {
  forbidden: [
    {
      name: 'no-circular',
      severity: 'error',
      comment: 'Modules that import each other cannot be understood, tested or moved on their own.',
      from: {},
      to: { circular: true },
    },
    {
      name: 'no-cross-feature',
      severity: 'error',
      comment:
        'A feature must not import another feature. Move what both need to src/components, src/lib or src/utils, ' +
        'or let the page combine the two features.',
      from: { path: '^src/features/([^/]+)/' },
      to: { path: '^src/features/', pathNot: '^src/features/$1/' },
    },
    {
      name: 'only-pages-import-pages',
      severity: 'error',
      comment: 'Pages are entry points. Code a page shares with others belongs in a feature or in shared code.',
      from: { path: '^src/', pathNot: '^src/pages/' },
      to: { path: '^src/pages/' },
    },
    {
      name: 'shared-code-not-to-features',
      severity: 'error',
      comment: 'Shared code must not depend on a feature. Move the code it needs out of the feature.',
      from: { path: '^src/(api|components|config|contexts|hooks|lib|utils)/' },
      to: { path: '^src/features/' },
    },
    {
      name: 'non-ui-code-not-to-ui',
      severity: 'error',
      comment: 'src/api, src/lib, src/utils and src/config hold no React code and must not import it.',
      from: { path: '^src/(api|config|lib|utils)/' },
      to: { path: '^src/(components|contexts|hooks)/' },
    },
    {
      name: 'config-is-a-leaf',
      severity: 'error',
      comment: 'src/config reads the environment and must not import other app code.',
      from: { path: '^src/config/' },
      to: { path: '^src/', pathNot: '^src/config/' },
    },
    {
      name: 'axios-only-in-http-layer',
      severity: 'error',
      comment:
        'Backend calls go through the generated client (src/api/generated) and the shared Axios instance ' +
        '(src/utils/api-client.ts); error handling goes through src/api/errors.ts. See AGENTS.md.',
      from: { path: '^src/', pathNot: '^src/(api/|utils/api-client\\.ts$)' },
      to: { path: 'node_modules/(axios/|[.]pnpm/axios@)' },
    },
    {
      name: 'no-dev-dependencies-in-app-code',
      severity: 'error',
      comment: 'App code must not import a devDependency: it is not installed in the production image.',
      from: { path: '^src/' },
      to: { dependencyTypes: ['npm-dev'], dependencyTypesNot: ['type-only'] },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: ['\\.test\\.tsx?$', '^src/api/generated/'] },
    tsPreCompilationDeps: true,
    tsConfig: { fileName: 'tsconfig.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['import', 'require', 'node', 'default', 'types'],
      mainFields: ['module', 'main', 'types', 'typings'],
    },
    reporterOptions: {
      text: { highlightFocused: true },
    },
  },
};
