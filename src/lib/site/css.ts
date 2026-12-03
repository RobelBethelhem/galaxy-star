// Inline styles with CSS custom properties (`--i`, `--d`, `--n`…), which React's CSSProperties type does not list.
import type { CSSProperties } from 'react';

export const css = (style: Record<string, string | number>): CSSProperties => style as CSSProperties;
