// What a website form says when POST /api/leads fails for a reason other than a field (submitCapture's `error`).
// The designs only draw field errors; these reuse the same `.err` line under the form.

export function captureErrorMessage(error: string | undefined): string {
  switch (error) {
    case 'rate_limited':
      return 'Too many attempts. Please wait a minute and try again.';
    case 'network':
      return 'We could not reach Galaxy Star. Check your connection and try again.';
    case 'form_disabled':
      return 'This form is closed at the moment. Please call or WhatsApp us instead.';
    default:
      return 'Something went wrong on our side. Please try again.';
  }
}

/** The visitor's "WhatsApp number or email" as the server accepts it (src/server/leads/forms.ts `contact`). */
export function isReachable(value: string): boolean {
  const v = value.trim();
  if (v.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  return v.replace(/\D/g, '').length >= 7;
}

/** At least 7 digits (the designs' and the server's phone check). */
export const hasPhoneDigits = (value: string): boolean => value.replace(/\D/g, '').length >= 7;
