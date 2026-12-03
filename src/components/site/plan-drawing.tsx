/** @jsxImportSource @/lib/copy */
// A floor plan's own drawing (18 Nov 2026, at the owner's request): where staff uploaded the home's drawing (Website
// listings › Floor plans), the property page, the Properties quick view and the project page show it in place of the
// designs' room diagram. *(An owner-approved deviation from the designs' markup inside the plan box.)* A plan without
// a drawing is the design's diagram, unchanged, so the design comparison is not affected.
// The drawing sits on white in both themes (plans are dark lines on a light sheet); a picture is served through
// next/image like every photo, an SVG as it is.
import type { CSSProperties } from 'react';
import type { PlanDrawing as Drawing } from '@/lib/site/property-search';
import { MediaImage } from './media-image';

const BOX: CSSProperties = {
  background: '#fff',
  borderRadius: '14px',
  padding: '12px',
  border: '1px solid rgb(0 0 0 / .08)',
};
const IMAGE: CSSProperties = {
  display: 'block',
  width: '100%',
  height: 'auto',
  maxHeight: '80vh',
  objectFit: 'contain',
};

export function PlanDrawing({ drawing, alt }: { drawing: Drawing; alt: string }) {
  return (
    <div className="plan-drawing" style={BOX}>
      {drawing.svg ? (
        // eslint-disable-next-line @next/next/no-img-element -- an SVG is not optimised: served as stored
        <img
          src={drawing.url}
          alt={alt}
          loading="lazy"
          style={IMAGE}
          {...(drawing.width && drawing.height ? { width: drawing.width, height: drawing.height } : {})}
        />
      ) : (
        <MediaImage
          media={drawing}
          alt={alt}
          sizes="(max-width: 760px) 100vw, 760px"
          loading="lazy"
          dimensions
          style={IMAGE}
        />
      )}
    </div>
  );
}
