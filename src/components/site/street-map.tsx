'use client';
/** @jsxImportSource @/lib/copy */
// The website's street map (8 Nov 2026, at the owner's request: it replaces the design's illustrative map, HANDOFF §12,
// inside the design's own map boxes; docs/plan.md "Maps"): MapLibre GL with OpenFreeMap's vector tiles (no key, no
// fee), "fiord" in the dark theme and "positron" in the light one. Each page renders its own pins (the design's
// `.ppin` price and name pins, the property page's `.pin` and `.poi`) into MapLibre markers through portals, so they
// keep their classes, links, hover and focus.
// - Performance: MapLibre (about 300 KB compressed) is imported only when a map box comes into view (the Properties and
//   Projects pages' Map view, the project page's Location tab, the property page's Location section): never in a
//   page's first-load JS (src/lib/maplibre.ts: its worker from /vendor, its few base rules injected, so the layouts'
//   stylesheets stay the design's: `pnpm css:check`).
// - Pins at the same place (a project's homes, approximate projects in one area) are stacked a pin's height apart; the
//   hovered or focused pin is drawn above the others (src/lib/maplibre.ts).
// - Gestures: page scrolling stays the page's (Ctrl + scroll or two fingers move the map: cooperative gestures), the
//   zoom buttons, no rotation or tilt; no animation with reduced motion.
import { createPortal } from 'react-dom';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ADDIS, type GeoPoint } from '@/lib/site/geo';
import {
  MAP_STYLES as STYLES,
  loadMapLibre,
  type MapInstance,
  type MapLibre,
  type MarkerInstance,
} from '@/lib/maplibre';
import { useTheme } from './chrome/stores';

export type StreetMapPoint = GeoPoint & { id: string };

/** A pin's height and a gap: the step between pins stacked at one place. */
const STACK_STEP = 34;

const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const placeKey = (p: GeoPoint) => `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;

const FILL: CSSProperties = { position: 'absolute', inset: '0' };
const CONTROLS: CSSProperties = {
  position: 'absolute',
  top: '12px',
  right: '12px',
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
  zIndex: 5,
};
const ZOOM_BUTTON: CSSProperties = {
  width: '44px',
  height: '44px',
  padding: '0',
  justifyContent: 'center',
  fontSize: '20px',
  lineHeight: '1',
};
const CORNER_TEXT: CSSProperties = {
  position: 'absolute',
  bottom: '6px',
  zIndex: 5,
  maxWidth: 'calc(100% - 12px)',
  padding: '2px 8px',
  borderRadius: '999px',
  background: 'var(--badge-bg)',
  color: 'var(--ink2)',
  font: '600 10.5px/1.6 Manrope, sans-serif',
};
const MESSAGE: CSSProperties = {
  ...FILL,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '24px',
  textAlign: 'center',
};

export function StreetMap({
  points,
  renderPin,
  className,
  style,
  label,
  role,
  zoom = 14,
  note,
}: {
  points: StreetMapPoint[];
  /** The pin's markup for a point (rendered into its marker). */
  renderPin: (id: string) => ReactNode;
  /** The design's map box: `mapbox` (Properties, Projects) or `map` (the project and property pages). */
  className: string;
  style?: CSSProperties;
  label: string;
  role?: 'img' | 'region';
  /** The zoom when every pin is at one place. */
  zoom?: number;
  /** A line in the map's lower left ("Approximate locations…"). */
  note?: string;
}) {
  const theme = useTheme();
  const box = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const map = useRef<MapInstance | null>(null);
  const lib = useRef<MapLibre | null>(null);
  const markers = useRef(
    new Map<string, { marker: MarkerInstance; el: HTMLDivElement; key: string; offset: number }>(),
  );
  const [visible, setVisible] = useState(false);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [slots, setSlots] = useState<Map<string, HTMLDivElement>>(new Map());
  const styleOf = useRef(theme);

  // Load once the box comes into view (a hidden tab pane loads when it is shown).
  useEffect(() => {
    const el = box.current;
    if (!el || visible) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setVisible(true);
      },
      { rootMargin: '300px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [visible]);

  // The map: created when visible, removed with the box.
  useEffect(() => {
    if (!visible || !holder.current) return;
    let gone = false;
    const markerSet = markers.current;
    loadMapLibre()
      .then((m) => {
        if (gone || !holder.current) return;
        lib.current = m;
        const instance = new m.Map({
          container: holder.current,
          style: STYLES[styleOf.current === 'light' ? 'light' : 'dark'],
          center: [ADDIS.lng, ADDIS.lat],
          zoom: 11,
          attributionControl: false,
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
          cooperativeGestures: true,
          maxZoom: 18,
          minZoom: 9,
        });
        instance.touchZoomRotate.disableRotation();
        instance.keyboard.disableRotation();
        instance.on('error', (e) => {
          // A tile that fails is retried by MapLibre; only a style that never loads leaves the map empty.
          if (!instance.isStyleLoaded() && /style/i.test(String(e.error?.message ?? ''))) setFailed(true);
        });
        map.current = instance;
        setReady(true);
      })
      .catch(() => {
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
      for (const { marker } of markerSet.values()) marker.remove();
      markerSet.clear();
      map.current?.remove();
      map.current = null;
      setReady(false);
      setSlots(new Map());
    };
  }, [visible]);

  // The theme's style.
  useEffect(() => {
    if (styleOf.current === theme) return;
    styleOf.current = theme;
    map.current?.setStyle(STYLES[theme === 'light' ? 'light' : 'dark']);
  }, [theme]);

  // The markers: one per point, pins at one place stacked; the view fits them when the set changes.
  const ids = points.map((p) => `${p.id}@${placeKey(p)}`).join('|');
  useEffect(() => {
    const m = lib.current;
    const instance = map.current;
    if (!ready || !m || !instance) return;
    const groups = new Map<string, string[]>();
    for (const p of points) groups.set(placeKey(p), [...(groups.get(placeKey(p)) ?? []), p.id]);
    const keep = new Set(points.map((p) => p.id));
    const current = markers.current;
    for (const [id, entry] of current) {
      if (!keep.has(id)) {
        entry.marker.remove();
        current.delete(id);
      }
    }
    for (const p of points) {
      const key = placeKey(p);
      const group = groups.get(key)!;
      const offset = (group.indexOf(p.id) - (group.length - 1) / 2) * STACK_STEP;
      const had = current.get(p.id);
      if (had && had.key === key && had.offset === offset) continue;
      had?.marker.remove();
      const el = had?.el ?? document.createElement('div');
      const marker = new m.Marker({ element: el, anchor: 'center', offset: [0, offset] })
        .setLngLat([p.lng, p.lat])
        .addTo(instance);
      current.set(p.id, { marker, el, key, offset });
    }
    setSlots(new Map([...current].map(([id, e]) => [id, e.el])));

    if (!points.length) return;
    const animate = !reducedMotion();
    const places = [...groups.keys()];
    if (places.length === 1) {
      instance.jumpTo({ center: [points[0]!.lng, points[0]!.lat], zoom });
      return;
    }
    const bounds = new m.LngLatBounds();
    for (const p of points) bounds.extend([p.lng, p.lat]);
    instance.fitBounds(bounds, { padding: { top: 70, bottom: 40, left: 50, right: 70 }, maxZoom: 15, animate });
    // `points` is read through `ids`: the markers change only when a point or its place does.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, ids, zoom]);

  const zoomBy = (d: number) => map.current?.zoomTo(map.current.getZoom() + d, { duration: reducedMotion() ? 0 : 250 });

  return (
    <div ref={box} className={className} style={style} role={role} aria-label={label}>
      <div ref={holder} style={FILL} />
      {[...slots].map(([id, el]) => createPortal(renderPin(id), el, id))}
      {ready && !failed && (
        <div style={CONTROLS}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={ZOOM_BUTTON}
            onClick={() => zoomBy(1)}
            aria-label="Zoom in"
          >
            +
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={ZOOM_BUTTON}
            onClick={() => zoomBy(-1)}
            aria-label="Zoom out"
          >
            −
          </button>
        </div>
      )}
      {note && ready && !failed && <span style={{ ...CORNER_TEXT, left: '6px', bottom: '30px' }}>{note}</span>}
      <span style={{ ...CORNER_TEXT, right: '6px' }}>
        <a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>
          OpenFreeMap
        </a>{' '}
        ©{' '}
        <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener noreferrer" style={{ color: 'inherit' }}>
          OpenMapTiles
        </a>{' '}
        ©{' '}
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noopener noreferrer"
          style={{ color: 'inherit' }}
        >
          OpenStreetMap
        </a>
      </span>
      {failed && (
        <div style={MESSAGE}>
          <span className="mini">The map could not load. Check the connection and reload the page.</span>
        </div>
      )}
    </div>
  );
}
