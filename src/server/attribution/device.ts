// Device class from the user agent (leads.device, touchpoints.device). Only the class is kept, never the user agent.
import 'server-only';

export type DeviceClass = 'mobile' | 'tablet' | 'desktop';

export function deviceOf(ua: string | null | undefined): DeviceClass | null {
  if (!ua) return null;
  if (/ipad|tablet|android(?!.*mobile)/i.test(ua)) return 'tablet';
  if (/mobi|iphone|ipod|android/i.test(ua)) return 'mobile';
  return 'desktop';
}
