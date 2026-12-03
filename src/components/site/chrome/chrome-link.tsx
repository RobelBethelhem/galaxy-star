/** @jsxImportSource @/lib/copy */
// An internal link as the designs write it (`<a href>`): a Next.js <Link> for routes (client-side navigation keeps
// the theme, the drawer state and the motion layer), a plain <a> for same-page `#hash` links and external URLs.
// Prefetching is off: the chrome holds ~40 links and most stay hidden in closed panels.
import Link from 'next/link';
import type { ComponentProps } from 'react';

export type ChromeLinkProps = Omit<ComponentProps<'a'>, 'href'> & { href: string };

export function ChromeLink({ href, ...rest }: ChromeLinkProps) {
  if (!href.startsWith('/') || href.startsWith('//')) return <a href={href} {...rest} />;
  return <Link href={href} prefetch={false} {...rest} />;
}
