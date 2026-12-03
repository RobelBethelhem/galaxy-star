'use client';
/** @jsxImportSource @/lib/copy */
// The Location maps of the project page (Projects.dc.html's project view: the project's `.ppin`) and the property page
// (Property.dc.html: the `.pin` and the project's `.poi` label), on the street map (street-map.tsx) at the project's
// place. The design's illustrative roads and route lines are gone with the drawing; the property page's nearby places
// and drive times are listed under the map (Property's `.poi` chips), since only the project has a place.
import { APPROX_PLACE, type MapPlace } from '@/lib/site/geo';
import { StreetMap } from './street-map';

export function ProjectLocationMap({ name, area, place }: { name: string; area: string; place: MapPlace }) {
  return (
    <StreetMap
      className="map"
      style={{ height: '400px' }}
      label={`Map showing ${name} in ${area}, Addis Ababa`}
      role="region"
      points={[{ id: 'project', lat: place.lat, lng: place.lng }]}
      renderPin={() => <span className="ppin on">{name}</span>}
      zoom={place.approx ? 13 : 15}
      note={place.approx ? APPROX_PLACE : undefined}
    />
  );
}

export function PropertyLocationMap({
  name,
  description,
  place,
}: {
  name: string;
  description: string;
  place: MapPlace;
}) {
  return (
    <StreetMap
      className="map"
      label={description}
      role="region"
      points={[{ id: 'property', lat: place.lat, lng: place.lng }]}
      renderPin={() => (
        <>
          <div className="pin" style={{ left: '0', top: '0' }} />
          <div
            className="poi"
            style={{ left: '20px', top: '-46px', color: 'var(--gold-ink)', borderColor: 'var(--gold-line)' }}
          >
            {name}
          </div>
        </>
      )}
      zoom={place.approx ? 13 : 15}
      note={place.approx ? APPROX_PLACE : undefined}
    />
  );
}
