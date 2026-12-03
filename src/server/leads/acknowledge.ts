// ── HOOK: acknowledgements to the visitor ───────────────────────────────────────
// HANDOFF §9: "Senders get an instant WhatsApp acknowledgement with the lead's reference number." WhatsApp Business
// (Phase 6) and email via Resend (Phase 4) are later phases: this is the one place they plug in. It runs after the
// submission is committed; a failure here never fails the submission. The Leads inbox's "Instant WhatsApp
// acknowledgement" switch is `site_settings['leads.ack'].enabled` (`ackEnabled()` in ./inbox.ts): check it here once
// messages are sent.
import 'server-only';
import type { CaptureFormKey } from '@/lib/capture-forms';

export type Acknowledgement = {
  form: CaptureFormKey;
  /** The lead reference (GS-000136), when a lead was created. */
  reference: string | null;
  locale: 'en' | 'am';
  phoneE164: string | null;
  email: string | null;
  /** Whether the visitor ticked the consent box (Home → Contact); other forms imply consent for this request only. */
  consent: boolean;
};

export async function acknowledgeSubmission(_ack: Acknowledgement): Promise<void> {
  // Not implemented yet: no messages are sent.
}
