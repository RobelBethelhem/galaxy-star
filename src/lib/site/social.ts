// The social accounts behind Home's footer icons (Main.dc.html: Facebook, Instagram, TikTok, YouTube), as the CRM's Home
// & pages "Footer & social links" saves them (site_settings `social`). Until an account's address is saved its icon
// keeps the design's placeholder link (the contact section). Browser-safe.

export const SOCIAL_NETWORKS = [
  ['facebook', 'Facebook'],
  ['instagram', 'Instagram'],
  ['tiktok', 'TikTok'],
  ['youtube', 'YouTube'],
] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number][0];
export type SocialLinks = Partial<Record<SocialNetwork, string>>;

/** An account address the website may link to: https, at most 300 characters; else null. */
export function socialUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value || value.length > 300) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.hostname.includes('.') ? url.href : null;
  } catch {
    return null;
  }
}

/** The saved links that are usable (anything else is left out). */
export function socialLinksOf(value: unknown): SocialLinks {
  const o = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const out: SocialLinks = {};
  for (const [key] of SOCIAL_NETWORKS) {
    const url = socialUrl(o[key]);
    if (url) out[key] = url;
  }
  return out;
}
