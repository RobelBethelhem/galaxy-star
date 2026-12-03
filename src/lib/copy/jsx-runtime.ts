// The website's JSX runtime (production): React's, with published wordings (./runtime.ts).
import * as runtime from 'react/jsx-runtime';
import { withWording } from './runtime';

export type { JSX } from 'react/jsx-runtime';
export const Fragment = runtime.Fragment;
export const jsx = withWording(runtime.jsx as never) as typeof runtime.jsx;
export const jsxs = withWording(runtime.jsxs as never) as typeof runtime.jsxs;
