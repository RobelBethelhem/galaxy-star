// Phone numbers from website forms → E.164 (leads.phone_e164). The visitor's own text stays in leads.phone.
import 'server-only';
import { parsePhoneNumberFromString, type CountryCode, type PhoneNumber } from 'libphonenumber-js';

export type NormalizedPhone = { e164: string; country: CountryCode | null };

/**
 * Ethiopian numbers in any common form (`09…`, `07…`, `9…`, `011…`, `+251…`, `251…`, `00251…`) and international
 * numbers (`+1 202 …`, `0044 …`). `dialCode` is the country code picked next to the field (Home contact, e.g. '+1');
 * without one, a number without a country code is read as Ethiopian. Returns null unless the number has a possible
 * length for its country.
 */
export function normalizePhone(text: string, dialCode?: string | null): NormalizedPhone | null {
  const raw = text.trim();
  if (!/\d/.test(raw) || raw.replace(/\D/g, '').length > 17) return null;
  const international = raw.startsWith('+') || raw.startsWith('00');
  let parsed: PhoneNumber | undefined;
  if (international) {
    parsed = parsePhoneNumberFromString(raw.startsWith('00') ? `+${raw.slice(2)}` : raw);
  } else if (dialCode && dialCode.replace(/\D/g, '') !== '251') {
    parsed = parsePhoneNumberFromString(raw, { defaultCallingCode: dialCode.replace(/\D/g, '') });
  } else {
    parsed = parsePhoneNumberFromString(raw, 'ET');
  }
  if (!parsed || !parsed.isPossible()) return null;
  return { e164: parsed.number, country: parsed.country ?? null };
}

const regionNames = new Intl.DisplayNames(['en'], { type: 'region' });

/** ISO country code → English name, as leads.country stores it ("Ethiopia", "United Arab Emirates"). */
export function countryName(code: CountryCode | null | undefined): string | null {
  if (!code) return null;
  try {
    return regionNames.of(code) ?? null;
  } catch {
    return null;
  }
}
