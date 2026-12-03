import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
    },
  },
  {
    // Every CRM screen is its own root layout (CLAUDE.md), so moving between them is always a full document load:
    // the designs' plain <a> elements are kept rather than next/link, which would only add client JavaScript.
    files: ['src/components/crm/**', 'src/app/(crm-*)/**'],
    rules: { '@next/next/no-html-link-for-pages': 'off' },
  },
  globalIgnores([
    // Every Next.js build directory: .next, and the NEXT_DIST_DIR / QA_DIST_DIR / E2E_DIST_DIR ones (.next-qa, .next-demo…).
    '.next*/**',
    'next-env.d.ts',
    'docs/**',
    'public/**',
    'reports/**',
    'storage/**',
    'coverage/**',
    'playwright-report/**',
    'test-results/**',
    'tests/visual/.cache/**',
  ]),
]);
