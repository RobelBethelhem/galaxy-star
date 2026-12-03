// The website's JSX runtime (development): React's, with published wordings (./runtime.ts).
import * as runtime from 'react/jsx-dev-runtime';
import { withWording } from './runtime';

export type { JSX } from 'react/jsx-runtime';
export const Fragment = runtime.Fragment;
export const jsxDEV = withWording(runtime.jsxDEV as never) as typeof runtime.jsxDEV;
