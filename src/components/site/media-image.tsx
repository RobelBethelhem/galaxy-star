/** @jsxImportSource @/lib/copy */
// A photo from the database (`media` rows, served from MEDIA_ROOT at /media/…) rendered as the design's plain <img>:
// same className, alt, loading and style, plus an optimised src/srcSet (AVIF/WebP via next/image) and a `sizes` that
// matches the CSS layout. Server component: no client JavaScript (getImageProps, not <Image>).
//   <MediaImage media={card.image} alt="" sizes="300px" loading="lazy" style={{ objectPosition: 'center' }} />
//   <MediaImage media={hero} alt="…" sizes="100vw" priority />   // only the page's LCP image
import { getImageProps } from 'next/image';
import type { CSSProperties } from 'react';
import { preload } from 'react-dom';

export type MediaSource = { url: string; width?: number | null; height?: number | null };

export type MediaImageProps = {
  media: MediaSource | string;
  alt: string;
  /** Rendered width per breakpoint, matching the CSS (e.g. "300px", "(max-width: 760px) 100vw, 50vw"). */
  sizes: string;
  className?: string;
  style?: CSSProperties;
  /** The design's `loading` attribute (omit when the design has none). */
  loading?: 'lazy' | 'eager';
  /** The page's hero/LCP image: preloaded in <head> with fetchpriority="high". */
  priority?: boolean;
  /**
   * `low` for an eager image that is often not shown (e.g. the logo of the other theme). React preloads every eager
   * <img> it renders on the server (a <link rel=preload> in <head>) unless it has fetchpriority="low"; with it, the
   * browser still fetches the image from the <img> itself, just after the page's important requests.
   */
  fetchPriority?: 'low';
  /** Also emit width/height attributes (only for images whose box the CSS doesn't size). */
  dimensions?: boolean;
};

export function MediaImage({
  media,
  alt,
  sizes,
  className,
  style,
  loading,
  priority = false,
  fetchPriority,
  dimensions = false,
}: MediaImageProps) {
  const src = typeof media === 'string' ? { url: media } : media;
  // `fill` only shapes the srcSet (widths from the configured device/image sizes); the CSS sizes the element.
  const { props } = getImageProps({ src: src.url, alt, fill: true, sizes, quality: 75 });
  if (priority) {
    preload(props.src, {
      as: 'image',
      imageSrcSet: props.srcSet,
      imageSizes: props.sizes,
      fetchPriority: 'high',
    });
  }
  const withSize = dimensions && src.width && src.height ? { width: src.width, height: src.height } : {};
  return (
    // eslint-disable-next-line @next/next/no-img-element -- getImageProps gives next/image's optimised src/srcSet
    <img
      className={className}
      src={props.src}
      srcSet={props.srcSet}
      sizes={props.sizes}
      alt={alt}
      loading={priority ? 'eager' : loading}
      fetchPriority={priority ? 'high' : fetchPriority}
      decoding="async"
      style={style}
      {...withSize}
    />
  );
}
