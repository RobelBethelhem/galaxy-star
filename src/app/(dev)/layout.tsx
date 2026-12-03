// Root layout for the development-only reference renderer (/dev/design). It loads no stylesheet of its own: each design
// page renders exactly the <link>/<style> tags its design file has.
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function DevLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
