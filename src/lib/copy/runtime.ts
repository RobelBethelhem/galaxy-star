// How a published wording reaches the website's markup without the markup changing: the website's components are
// compiled with this JSX runtime (`/** @jsxImportSource @/lib/copy */` at the top of each file), which gives every
// host element that carries text (a string child, or a placeholder, aria-label, alt or title) to `Wording`. That
// component looks the text up in the language's published wordings and renders the element itself, so the DOM is
// the design's, with or without a wording.
// - In Server Components the wordings are the request's (./server.ts loads them once per render); the component runs
//   on the server and leaves nothing in the browser.
// - In Client Components they come from the layout's provider (./provider.tsx) through context.
// One module serves both: React's server build has no createContext, which is how it tells them apart.
import * as React from 'react';
import { COPY_ATTRIBUTES, COPY_SKIPPED_TAGS, isWording, wordingOf, type CopyMap } from './text';

type Props = Record<string, unknown>;
type Factory = (type: unknown, props: Props, ...rest: unknown[]) => React.ReactElement;

const EMPTY: CopyMap = new Map();
const IS_SERVER_COMPONENTS = typeof (React as { createContext?: unknown }).createContext !== 'function';

/** The browser's wordings (Client Components). Null in Server Components. */
export const CopyContext: React.Context<CopyMap> | null = IS_SERVER_COMPONENTS
  ? null
  : (React as unknown as { createContext: <T>(v: T) => React.Context<T> }).createContext<CopyMap>(EMPTY);

/** The request's wordings (Server Components): set by ./server.ts, read here. */
export type RequestCopy = { map: CopyMap | null; loading: Promise<CopyMap> | null };
export const requestCopy: () => RequestCopy = IS_SERVER_COMPONENTS
  ? React.cache((): RequestCopy => ({ map: null, loading: null }))
  : () => ({ map: EMPTY, loading: null });
/** Set by ./server.ts: loads the request's wordings (once per render) when a page has not loaded them before its markup. */
let loader: (() => Promise<CopyMap>) | null = null;
export function setCopyLoader(fn: () => Promise<CopyMap>): void {
  loader = fn;
}

const hasText = (children: unknown): boolean =>
  typeof children === 'string'
    ? isWording(children)
    : Array.isArray(children) && children.some((c) => typeof c === 'string' && isWording(c));

/** Does this host element carry wording? */
export function carriesWording(type: unknown, props: Props | null | undefined): boolean {
  if (typeof type !== 'string' || !props || COPY_SKIPPED_TAGS.has(type)) return false;
  if (hasText(props.children)) return true;
  for (const a of COPY_ATTRIBUTES) {
    const v = props[a];
    if (typeof v === 'string' && isWording(v)) return true;
  }
  return false;
}

/** The element's props with the published wordings (the same object when nothing is published for it). */
export function reworded(map: CopyMap, props: Props): Props {
  if (!map.size) return props;
  let next: Props | null = null;
  const { children } = props;
  if (typeof children === 'string') {
    const to = wordingOf(map, children);
    if (to !== children) next = { ...props, children: to };
  } else if (Array.isArray(children)) {
    let list: unknown[] | null = null;
    children.forEach((c, i) => {
      if (typeof c !== 'string') return;
      const to = wordingOf(map, c);
      if (to !== c) (list ??= [...children])[i] = to;
    });
    if (list) next = { ...props, children: list };
  }
  for (const a of COPY_ATTRIBUTES) {
    const v = props[a];
    if (typeof v !== 'string') continue;
    const to = wordingOf(map, v);
    if (to !== v) (next ??= { ...props })[a] = to;
  }
  return next ?? props;
}

type WordingProps = { as: string; make: Factory; rest: unknown[]; props: Props };

/** Renders the host element with the published wordings. */
function Wording({ as, make, rest, props }: WordingProps): React.ReactNode {
  if (CopyContext) return make(as, reworded(React.use(CopyContext), props), ...rest);
  const request = requestCopy();
  if (request.map) return make(as, reworded(request.map, props), ...rest);
  if (!loader) return make(as, props, ...rest);
  return loader().then((map) => make(as, reworded(map, props), ...rest)) as unknown as React.ReactNode;
}

/** Wraps React's jsx / jsxs / jsxDEV: host elements with wording render through `Wording`, the rest as they are. */
export function withWording(make: Factory): Factory {
  return (type, props, key, ...rest) => {
    if (!carriesWording(type, props)) return make(type, props, key, ...rest);
    // The element's own factory call keeps its static-children flag and debug arguments; the key stays on the
    // wrapper, where React reads it.
    const inner: WordingProps = { as: type as string, make, rest: [undefined, ...rest], props };
    return make(Wording, inner as unknown as Props, key, ...rest);
  };
}
