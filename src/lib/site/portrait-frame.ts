// The leadership cards' photo frame (About › Leadership; at the owner's request, 10 Nov 2026: the design's 76 px
// circle was too small to see a person in). Once a person has a portrait, every card's frame (`.tm .mono`, the
// design's gold ring) is a tall photo box across the card, and a card without a portrait keeps its icon in the same
// box, so the row stays even. With no portrait at all the cards are the design's, without these styles.
// They are inline styles on the design's own elements (gs-web.css stays as it is), shared by the website's component
// (src/components/site/about/sections.tsx) and the page editor's preview (src/components/crm/website/page-editor.tsx).

/** On `.mono`: the ring becomes a box as wide as the card. */
export const PORTRAIT_FRAME = { width: '100%', height: 'auto', aspectRatio: '4 / 5', borderRadius: '18px' } as const;
/** On `.mono > span`: the inside of the ring. */
export const PORTRAIT_INNER = { position: 'relative', borderRadius: '15px', overflow: 'hidden' } as const;
/** On the portrait: it fills the box whatever its own shape (it never sizes the box), the face kept in view. */
export const PORTRAIT_IMAGE = {
  position: 'absolute',
  inset: '0',
  width: '100%',
  height: '100%',
  objectFit: 'cover',
  objectPosition: 'center 20%',
  borderRadius: '15px',
} as const;
/** The icon's size in the box (30 in the design's circle). */
export const PORTRAIT_ICON_SIZE = 56;
/** The rendered width of a portrait, for the image's `sizes`. */
export const PORTRAIT_SIZES = '(max-width: 560px) 92vw, 300px';
