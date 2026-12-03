// /dev/design/<File>?theme=light|dark&motion=off: the reference render of one design file (docs/plan.md §2.3).
//   /dev/design/Main?theme=light   the dark page rendered with theme="light" (what production is compared with)
//   /dev/design/MainLight          the …Light wrapper file exactly as the canvas shows it
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { devToolsEnabled } from '@/lib/dev-tools';
import { loadDesignTree } from '../../../../../../tools/dc/load';
import { DesignRenderer } from '../../../../../../tools/dc/runtime';
import { rewriteUrl } from '../../../../../../tools/dc/urls';

export const dynamic = 'force-dynamic';

function load(file: string) {
  if (!devToolsEnabled() || !/^[A-Za-z]+$/.test(file)) notFound();
  try {
    return loadDesignTree(file);
  } catch {
    notFound();
  }
}

export async function generateMetadata({ params }: PageProps<'/dev/design/[file]'>): Promise<Metadata> {
  const { file } = await params;
  return { title: `${load(file)[file]!.title} · reference render` };
}

export default async function DesignPage({ params, searchParams }: PageProps<'/dev/design/[file]'>) {
  const { file } = await params;
  const query = await searchParams;
  const docs = load(file);
  const entry = docs[file]!;
  const props: Record<string, unknown> = {};
  if (query.theme === 'light' || query.theme === 'dark') props.theme = query.theme;
  if (query.motion === 'off') props.motion = false;

  // The page's <head> as the design file has it, then the helmets of every mounted design, in mount order.
  const helmets = [entry, ...Object.values(docs).filter((d) => d !== entry)].map((d) => d.helmet);
  return (
    <>
      {entry.stylesheets.map((href) => (
        <link key={href} rel="stylesheet" href={rewriteUrl(href)} />
      ))}
      {entry.scripts.map((src) => (
        // Synchronous on purpose, as in the design's <head>: Lenis must exist before the design logic mounts.
        // eslint-disable-next-line @next/next/no-sync-scripts
        <script key={src} src={rewriteUrl(src)} />
      ))}
      {helmets.flatMap((h, i) => [
        ...h.links.map((href) => <link key={`${i}-${href}`} rel="stylesheet" href={href} />),
        ...h.styles.map((css, j) => <style key={`${i}-s${j}`} dangerouslySetInnerHTML={{ __html: css }} />),
      ])}
      <DesignRenderer docs={docs} entry={file} props={props} />
    </>
  );
}
