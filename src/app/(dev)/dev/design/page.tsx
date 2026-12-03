import Link from 'next/link';
import { notFound } from 'next/navigation';
import { devToolsEnabled } from '@/lib/dev-tools';
import { designNames } from '../../../../../tools/dc/load';

export const dynamic = 'force-dynamic';

/** Index of the reference renders: every design file, plus each dark page in the light theme. */
export default function DesignIndex() {
  if (!devToolsEnabled()) notFound();
  const names = designNames();
  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 32, maxWidth: 900 }}>
      <h1>Design reference renders</h1>
      <p>
        Rendered by <code>tools/dc</code> from <code>docs/design-handoff/design/*.dc.html</code>. Add{' '}
        <code>?theme=light</code> or <code>?motion=off</code> to a dark page.
      </p>
      <ul style={{ columns: 2, lineHeight: 1.9 }}>
        {names.map((n) => (
          <li key={n}>
            <Link href={`/dev/design/${n}`}>{n}</Link>
            {!n.endsWith('Light') && (
              <>
                {' · '}
                <Link href={`/dev/design/${n}?theme=light`}>light</Link>
              </>
            )}
          </li>
        ))}
      </ul>
    </main>
  );
}
