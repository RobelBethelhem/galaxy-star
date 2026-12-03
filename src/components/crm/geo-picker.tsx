'use client';
// "Location on the map" (an addition to CrmProjects, `data-qa-extra`): the website's street map (MapLibre with
// OpenFreeMap, src/lib/maplibre.ts) where a click puts the project's pin and the pin can be dragged; both set its GPS
// location. Without one, the map shows the area's centre, where the website puts the project meanwhile (approximate).
// The other projects show as small labels, for reference. The GPS fields next to it are the keyboard's way to set it.
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { Gps } from '@/lib/crm/gps';
import { gpsValue } from '@/lib/crm/gps';
import { MAP_STYLES, loadMapLibre, type MapInstance, type MapLibre, type MarkerInstance } from '@/lib/maplibre';
import { ADDIS, type GeoPoint } from '@/lib/site/geo';

export type GeoOther = GeoPoint & { id: string; label: string };

const BOX: CSSProperties = {
  position: 'relative',
  height: '320px',
  borderRadius: '14px',
  overflow: 'hidden',
  background: 'var(--k-0A1028)',
  border: '1px solid var(--k-1E2A5A)',
};
const FILL: CSSProperties = { position: 'absolute', inset: '0' };
const PIN: CSSProperties = {
  position: 'absolute',
  translate: '-50% -100%',
  marginTop: '-8px',
  padding: '5px 10px',
  borderRadius: '999px',
  background: 'var(--k-D9AE5F)',
  color: 'var(--k-0A0F24)',
  font: '800 12px Manrope, sans-serif',
  boxShadow: '0 6px 18px rgb(0 0 0 / .35)',
  whiteSpace: 'nowrap',
  cursor: 'grab',
};
const DOT: CSSProperties = {
  position: 'absolute',
  width: '14px',
  height: '14px',
  translate: '-50% -50%',
  borderRadius: '50%',
  background: 'var(--k-D9AE5F)',
  border: '3px solid var(--k-0A0F24)',
};
const OTHER: CSSProperties = {
  position: 'absolute',
  translate: '-50% -50%',
  padding: '2px 7px',
  borderRadius: '999px',
  border: '1px solid var(--k-26326A)',
  background: 'var(--k-0E1631)',
  color: 'var(--k-8690B0)',
  font: '700 10.5px Manrope, sans-serif',
  whiteSpace: 'nowrap',
  pointerEvents: 'none',
  opacity: 0.85,
};
const NOTE: CSSProperties = {
  position: 'absolute',
  left: '6px',
  bottom: '6px',
  padding: '2px 8px',
  borderRadius: '999px',
  background: 'var(--k-0E1631)',
  color: 'var(--k-B9C0DA)',
  font: '600 10.5px/1.6 Manrope, sans-serif',
};

/** Builds a marker element with inline styles (the marker lives outside React). */
function element(styles: CSSProperties[], text?: string): HTMLDivElement {
  const el = document.createElement('div');
  for (const s of styles) {
    const child = document.createElement('span');
    Object.assign(child.style, s);
    el.appendChild(child);
  }
  if (text !== undefined) el.lastElementChild!.textContent = text;
  return el;
}

export function GeoPicker({
  value,
  centre,
  label,
  others,
  onPick,
  disabled = false,
}: {
  /** The GPS location set (or typed), or null. */
  value: Gps | null;
  /** Where the website puts it without one (its area's centre), or null. */
  centre: GeoPoint | null;
  /** The pin's text. */
  label: string;
  others: GeoOther[];
  onPick: (g: Gps) => void;
  disabled?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const holder = useRef<HTMLDivElement>(null);
  const map = useRef<MapInstance | null>(null);
  const lib = useRef<MapLibre | null>(null);
  const pin = useRef<MarkerInstance | null>(null);
  const pick = useRef(onPick);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    pick.current = onPick;
  }, [onPick]);

  useEffect(() => {
    if (!holder.current) return;
    let gone = false;
    let observer: MutationObserver | null = null;
    loadMapLibre()
      .then((m) => {
        if (gone || !holder.current) return;
        lib.current = m;
        const root = holder.current.closest('.crm');
        const themeOf = () => (root?.classList.contains('light') ? MAP_STYLES.light : MAP_STYLES.dark);
        const at = value ?? centre ?? ADDIS;
        const instance = new m.Map({
          container: holder.current,
          style: themeOf(),
          center: [at.lng, at.lat],
          zoom: value ? 16 : centre ? 14 : 11,
          attributionControl: false,
          dragRotate: false,
          pitchWithRotate: false,
          touchPitch: false,
          maxZoom: 19,
          minZoom: 9,
        });
        instance.touchZoomRotate.disableRotation();
        instance.on('click', (e) => {
          if (!disabled) pick.current({ lat: gpsValue(e.lngLat.lat), lng: gpsValue(e.lngLat.lng) });
        });
        if (root) {
          observer = new MutationObserver(() => instance.setStyle(themeOf()));
          observer.observe(root, { attributes: true, attributeFilter: ['class'] });
        }
        map.current = instance;
        setReady(true);
      })
      .catch(() => {
        if (!gone) setFailed(true);
      });
    return () => {
      gone = true;
      observer?.disconnect();
      map.current?.remove();
      map.current = null;
      pin.current = null;
      setReady(false);
    };
    // The map is made once; the pin and the view follow the props below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The other projects, for reference.
  const othersKey = others.map((o) => `${o.id}@${o.lat},${o.lng}:${o.label}`).join('|');
  useEffect(() => {
    const m = lib.current;
    const instance = map.current;
    if (!ready || !m || !instance) return;
    const added = others.map((o) =>
      new m.Marker({ element: element([OTHER], o.label) }).setLngLat([o.lng, o.lat]).addTo(instance),
    );
    return () => added.forEach((a) => a.remove());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, othersKey]);

  // The project's pin: at its GPS location (draggable), else at its area's centre (approximate).
  const at = value ?? centre;
  const exact = !!value;
  useEffect(() => {
    const m = lib.current;
    const instance = map.current;
    if (!ready || !m || !instance) return;
    pin.current?.remove();
    pin.current = null;
    if (!at) return;
    const marker = new m.Marker({ element: element([DOT, PIN], label), draggable: !disabled && exact })
      .setLngLat([at.lng, at.lat])
      .addTo(instance);
    marker.on('dragend', () => {
      const p = marker.getLngLat();
      pick.current({ lat: gpsValue(p.lat), lng: gpsValue(p.lng) });
    });
    pin.current = marker;
    const bounds = instance.getBounds();
    if (!bounds.contains([at.lng, at.lat])) instance.jumpTo({ center: [at.lng, at.lat] });
    // `at` is read through its coordinates: a new object at the same place keeps the pin.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, at?.lat, at?.lng, label, disabled, exact]);

  return (
    <div ref={box} style={BOX}>
      <div ref={holder} style={{ ...FILL, cursor: disabled ? 'default' : 'crosshair' }} aria-hidden="true" />
      {ready && !value && centre && (
        <span style={{ ...NOTE, bottom: '30px' }}>Approximate: its site’s place. Click the plot to set it.</span>
      )}
      <span style={{ ...NOTE, left: 'auto', right: '6px' }}>
        © OpenFreeMap © OpenMapTiles ©{' '}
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
        <span style={{ ...NOTE, bottom: 'auto', top: '6px' }}>
          The map could not load: type the GPS location below.
        </span>
      )}
    </div>
  );
}
