'use client';
/* eslint-disable react-hooks/refs -- Each mounted design keeps its logic instance (an imperative, class-component-like
   object) in a ref and reads it while rendering, exactly as a class component reads `this`. Dev-only tooling. */
// Reference renderer: a minimal stand-in for the canvas runtime (support.js, not in the handoff) that renders a parsed
// design in the browser, with its own logic class. Development only (/dev/design/<File>).
//
// Semantics, from HANDOFF §3: `class Component extends DCLogic` is React-like (this.state, setState, props, lifecycle
// methods); `renderVals()` returns the values the template holes read. `sc-for` repeats its children per item,
// `sc-if` renders them when truthy, `dc-import` mounts another design. None of them adds an element.
import {
  Component as ReactComponent,
  createElement,
  Fragment,
  useEffect,
  useReducer,
  useRef,
  type ReactNode,
} from 'react';
import { BOOLEAN_ATTRS, hasChangeHandler, isEditorHint, parseStyle, reactPropName } from './attrs';
import { interpolate, resolveHole, singleHole, type Scope } from './holes';
import type { DcDocument, DcNode } from './types';
import { rewriteUrl } from './urls';

type Props = Record<string, unknown>;
type Instance = {
  props: Props;
  state: Record<string, unknown>;
  renderVals: () => Scope;
  componentDidMount?: () => void;
  componentDidUpdate?: (prevProps: Props, prevState: Record<string, unknown>) => void;
  componentWillUnmount?: () => void;
  __setState: (update: unknown, cb?: () => void) => void;
  __callbacks: (() => void)[];
};

/** Base class the designs extend. setState merges and re-renders, as in React. */
class DCLogic {
  props: Props;
  state: Record<string, unknown> = {};
  constructor(props: Props) {
    this.props = props;
  }
  setState(update: unknown, cb?: () => void) {
    (this as unknown as Instance).__setState(update, cb);
  }
}

const compiled = new Map<string, new (props: Props) => Instance>();
function compile(doc: DcDocument) {
  let cls = compiled.get(doc.name);
  if (!cls) {
    cls = new Function('DCLogic', `${doc.logic}\n;return Component;`)(DCLogic) as new (props: Props) => Instance;
    compiled.set(doc.name, cls);
  }
  return cls;
}

/** Binds every method so handlers returned from renderVals() keep `this` (getters are left alone). */
function autobind(instance: object) {
  for (
    let proto = Object.getPrototypeOf(instance);
    proto && proto !== Object.prototype;
    proto = Object.getPrototypeOf(proto)
  ) {
    for (const key of Object.getOwnPropertyNames(proto)) {
      const desc = Object.getOwnPropertyDescriptor(proto, key);
      if (key !== 'constructor' && desc && typeof desc.value === 'function' && !Object.hasOwn(instance, key)) {
        (instance as Record<string, unknown>)[key] = (desc.value as (...a: unknown[]) => unknown).bind(instance);
      }
    }
  }
}

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

function elementProps(node: Exclude<DcNode, string>, scope: Scope, key: number): Record<string, unknown> {
  const props: Record<string, unknown> = { key };
  const controlled = hasChangeHandler(node.attrs);
  for (const [name, raw] of node.attrs) {
    if (isEditorHint(name)) continue;
    const expr = singleHole(raw);
    let value: unknown = expr !== null ? resolveHole(expr, scope) : interpolate(raw, scope);
    if (typeof value === 'string') value = rewriteUrl(value);
    let prop = reactPropName(name);
    if (prop === 'style' && typeof value === 'string') value = Object.fromEntries(parseStyle(value));
    if (BOOLEAN_ATTRS.has(prop) && value === '') value = true;
    if (value === undefined || value === null || value === false) continue;
    if (!controlled && prop === 'value' && node.tag !== 'option') prop = 'defaultValue';
    if (!controlled && prop === 'checked') prop = 'defaultChecked';
    props[prop] = value;
  }
  return props;
}

function renderNodes(nodes: DcNode[], scope: Scope, docs: Record<string, DcDocument>): ReactNode[] {
  return nodes.map((node, i) => {
    if (typeof node === 'string') return interpolate(node, scope);
    const attr = (n: string) => node.attrs.find(([k]) => k === n)?.[1] ?? '';
    const value = (n: string) => {
      const raw = attr(n);
      const expr = singleHole(raw);
      return expr !== null ? resolveHole(expr, scope) : interpolate(raw, scope);
    };
    if (node.tag === 'sc-for') {
      const list = value('list');
      const as = attr('as');
      return (
        <Fragment key={i}>
          {(Array.isArray(list) ? list : []).map((item, j) => (
            <Fragment key={j}>{renderNodes(node.children, { ...scope, [as]: item }, docs)}</Fragment>
          ))}
        </Fragment>
      );
    }
    if (node.tag === 'sc-if') {
      return value('value') ? <Fragment key={i}>{renderNodes(node.children, scope, docs)}</Fragment> : null;
    }
    if (node.tag === 'dc-import') {
      const name = attr('name');
      const props: Props = {};
      for (const [k] of node.attrs) if (k !== 'name' && !isEditorHint(k)) props[k] = value(k);
      return <DcComponent key={i} name={name} docs={docs} props={{ ...docs[name]?.defaultProps, ...props }} />;
    }
    const children = VOID.has(node.tag) ? [] : renderNodes(node.children, scope, docs);
    return createElement(node.tag, elementProps(node, scope, i), ...(children.length ? [children] : []));
  });
}

/** One mounted design: an instance of its logic class, re-rendered on setState. */
function DcComponent({ name, docs, props }: { name: string; docs: Record<string, DcDocument>; props: Props }) {
  const doc = docs[name];
  if (!doc) throw new Error(`dc-import: design "${name}" was not loaded`);
  const [, rerender] = useReducer((x: number) => x + 1, 0);
  const ref = useRef<Instance | null>(null);
  const committed = useRef<{ props: Props; state: Record<string, unknown> } | null>(null);

  if (!ref.current) {
    const instance = new (compile(doc))(props);
    instance.state ??= {};
    instance.__callbacks = [];
    instance.__setState = (update, cb) => {
      const patch =
        typeof update === 'function'
          ? (update as (s: Record<string, unknown>, p: Props) => unknown)(instance.state, instance.props)
          : update;
      if (patch && typeof patch === 'object') instance.state = { ...instance.state, ...(patch as object) };
      if (cb) instance.__callbacks.push(cb);
      rerender();
    };
    autobind(instance);
    ref.current = instance;
  }
  const instance = ref.current;
  instance.props = props;

  useEffect(() => {
    instance.componentDidMount?.();
    return () => instance.componentWillUnmount?.();
  }, [instance]);
  useEffect(() => {
    const prev = committed.current;
    committed.current = { props: instance.props, state: instance.state };
    if (prev && (prev.props !== instance.props || prev.state !== instance.state)) {
      instance.componentDidUpdate?.(prev.props, prev.state);
    }
    instance.__callbacks.splice(0).forEach((cb) => cb());
  });

  return <>{renderNodes(doc.root, instance.renderVals() ?? {}, docs)}</>;
}

class ErrorBoundary extends ReactComponent<{ children: ReactNode }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error) {
    document.documentElement.dataset.dcError = error.message;
  }
  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <pre style={{ padding: 24, color: '#b00020', whiteSpace: 'pre-wrap' }}>
        Design render failed: {this.state.error.message}
        {'\n'}
        {this.state.error.stack}
      </pre>
    );
  }
}

/** Client-only: the design logic uses window, localStorage, matchMedia… so nothing renders on the server. */
export function DesignRenderer({
  docs,
  entry,
  props,
}: {
  docs: Record<string, DcDocument>;
  entry: string;
  props: Props;
}) {
  const [mounted, setMounted] = useReducer(() => true, false);
  useEffect(() => setMounted(), []);
  useEffect(() => {
    if (mounted) document.documentElement.dataset.dcReady = '1';
  }, [mounted]);
  if (!mounted) return null;
  return (
    <ErrorBoundary>
      <DcComponent name={entry} docs={docs} props={{ ...docs[entry]!.defaultProps, ...props }} />
    </ErrorBoundary>
  );
}
