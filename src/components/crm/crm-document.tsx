import type { CSSProperties, ReactNode } from 'react';
import { preload } from 'react-dom';
import { cookies } from 'next/headers';
import { FONT_PRELOADS } from '@/lib/fonts.generated';
import { CRM_THEME_COOKIE, type Theme } from '@/lib/theme';

/** The CRM theme saved by the top bar's toggle (dark by default). */
export async function crmTheme(): Promise<Theme> {
  return (await cookies()).get(CRM_THEME_COOKIE)?.value === 'light' ? 'light' : 'dark';
}

/**
 * The <html> document shared by the 13 CRM root layouts (and the sign-in screens). Each layout imports its own
 * stylesheets first. The root element is the design's `<div class="{{rootCls}}">`: `crm`, plus `light` from the theme
 * cookie. (`still` was the canvas "motion off" prop; reduced motion is handled by the CSS media queries.)
 */
export async function CrmDocument({ children, bodyStyle }: { children: ReactNode; bodyStyle?: CSSProperties }) {
  const theme = await crmTheme();
  for (const href of FONT_PRELOADS.crm) preload(href, { as: 'font', type: 'font/woff2', crossOrigin: '' });
  return (
    <html lang="en">
      <body style={bodyStyle}>
        <div className={theme === 'light' ? 'crm light' : 'crm'}>{children}</div>
      </body>
    </html>
  );
}
