'use client';
// MapLibre GL for the website's street map (src/components/site/street-map.tsx) and the CRM's location picker
// (src/components/crm/geo-picker.tsx): imported on first use only (never in a page's first-load JS), its worker served
// from /vendor (scripts/map-worker.ts copies the pinned package's), its few base rules injected once (so no layout
// gains a stylesheet: the website's and the CRM's stay the designs', `pnpm css:check`). Tiles and styles: OpenFreeMap
// (no key, no fee; attribution shown on each map).
export type MapLibre = typeof import('maplibre-gl');
export type MapInstance = InstanceType<MapLibre['Map']>;
export type MarkerInstance = InstanceType<MapLibre['Marker']>;

/** OpenFreeMap's styles: "fiord" (dark blue) for the dark themes, "positron" for the light ones. */
export const MAP_STYLES = {
  dark: 'https://tiles.openfreemap.org/styles/fiord',
  light: 'https://tiles.openfreemap.org/styles/positron',
} as const;
// MapLibre's own base rules (maplibre-gl.css, BSD-3-Clause), only those the map and its markers need; a marker whose pin
// is hovered, highlighted (`.on`: its card is hovered) or focused is drawn above the others.
const BASE_CSS = `.maplibregl-map{overflow:hidden;position:relative;-webkit-tap-highlight-color:rgb(0 0 0/0)}
.maplibregl-canvas{position:absolute;left:0;top:0}
.maplibregl-canvas-container.maplibregl-interactive{cursor:grab;user-select:none}
.maplibregl-canvas-container.maplibregl-interactive:active{cursor:grabbing}
.maplibregl-canvas-container.maplibregl-touch-zoom-rotate,.maplibregl-canvas-container.maplibregl-touch-zoom-rotate .maplibregl-canvas{touch-action:pan-x pan-y}
.maplibregl-canvas-container.maplibregl-touch-drag-pan,.maplibregl-canvas-container.maplibregl-touch-drag-pan .maplibregl-canvas{touch-action:pinch-zoom}
.maplibregl-canvas-container.maplibregl-touch-zoom-rotate.maplibregl-touch-drag-pan,.maplibregl-canvas-container.maplibregl-touch-zoom-rotate.maplibregl-touch-drag-pan .maplibregl-canvas{touch-action:none}
.maplibregl-canvas-container.maplibregl-touch-drag-pan.maplibregl-cooperative-gestures,.maplibregl-canvas-container.maplibregl-touch-drag-pan.maplibregl-cooperative-gestures .maplibregl-canvas{touch-action:pan-x pan-y}
.maplibregl-marker{position:absolute;top:0;left:0;will-change:transform}
.maplibregl-marker:has(.on),.maplibregl-marker:hover{z-index:6}
.maplibregl-marker:has(:focus-visible){z-index:7}
.maplibregl-cooperative-gesture-screen{background:rgba(0,0,0,.4);position:absolute;inset:0;display:flex;justify-content:center;align-items:center;color:#fff;padding:1rem;font-size:1.1em;line-height:1.3;text-align:center;opacity:0;pointer-events:none;transition:opacity 1s 1s;z-index:9}
.maplibregl-cooperative-gesture-screen.maplibregl-show{opacity:1;transition:opacity .05s}
.maplibregl-cooperative-gesture-screen .maplibregl-mobile-message{display:none}
@media (hover:none),(pointer:coarse){.maplibregl-cooperative-gesture-screen .maplibregl-desktop-message{display:none}.maplibregl-cooperative-gesture-screen .maplibregl-mobile-message{display:block}}`;

let loading: Promise<MapLibre> | null = null;
/** MapLibre, once: its worker from /vendor and its base rules. */
export function loadMapLibre(): Promise<MapLibre> {
  loading ??= import('maplibre-gl').then((m) => {
    m.setWorkerUrl(`/vendor/maplibre-gl-${m.getVersion()}/maplibre-gl-worker.mjs`);
    if (!document.getElementById('gs-maplibre')) {
      const style = document.createElement('style');
      style.id = 'gs-maplibre';
      style.textContent = BASE_CSS;
      document.head.appendChild(style);
    }
    return m;
  });
  loading.catch(() => {
    loading = null;
  });
  return loading;
}
