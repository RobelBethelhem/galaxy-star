'use client';
/** @jsxImportSource @/lib/copy */
// The project view's two "WhatsApp or email" forms (Projects.dc.html `sub*`, `bro*`):
// - Construction → "Send me updates": POST /api/leads `follow_updates` (a project follower, no lead: no reference)
// - Brochure → "Send me the brochure": `brochure` with `contact` only (a lead; the confirmation shows its reference)
// The design's check first (a WhatsApp number or an email, re-checked as the visitor types), then the server's.
// Their state lives in the view's provider, so it survives tab switches as in the design.
import { useRef, type CSSProperties } from 'react';
import { submitCapture } from '@/lib/capture-client';
import { captureErrorMessage, isReachable } from '@/lib/site/form-errors';
import { useProjectView, type ContactForm } from './state';

const CONTACT_ERROR = 'Enter a WhatsApp number or email.';
const ERROR_STYLE: CSSProperties = { flexBasis: '100%' };
const PLACEHOLDER = '+251 9X XXX XXXX or you@example.com';

function useContactForm(
  form: ContactForm,
  set: (patch: Partial<ContactForm>) => void,
  send: (contact: string) => ReturnType<typeof submitCapture>,
) {
  const busy = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const localBad = form.tried && !isReachable(form.value);
  const error = localBad ? CONTACT_ERROR : form.serverError;
  const submit = async () => {
    if (busy.current) return;
    if (!isReachable(form.value)) {
      set({ tried: true, serverError: null });
      input.current?.focus();
      return;
    }
    busy.current = true;
    const res = await send(form.value.trim());
    busy.current = false;
    if (res.ok) {
      set({ tried: false, serverError: null, done: true, reference: res.reference ?? '' });
      return;
    }
    const errors = res.errors ?? {};
    set({
      tried: true,
      serverError: errors.contact ? CONTACT_ERROR : (Object.values(errors)[0] ?? captureErrorMessage(res.error)),
    });
  };
  const inputProps = (errorId: string) => ({
    ref: input,
    type: 'text',
    className: error ? 'bad' : undefined,
    value: form.value,
    onChange: (e: { target: { value: string } }) => set({ value: e.target.value, serverError: null }),
    placeholder: PLACEHOLDER,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': error ? errorId : undefined,
  });
  return { submit, error, inputProps };
}

/** Construction → "Get monthly site photos and progress on WhatsApp". */
export function FollowUpdates() {
  const v = useProjectView();
  const p = v.data.project;
  const f = useContactForm(v.follow, v.setFollow, (contact) =>
    submitCapture('follow_updates', { fields: { contact }, context: { projectId: p.id } }),
  );
  return (
    <div className="glowb">
      <div className="inner" style={{ padding: '22px' }}>
        {v.follow.done ? (
          <div role="status" style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
            <span className="tick">✓</span>
            <span className="t-ink2">{`Subscribed. The next update for ${p.name} arrives at the start of the month.`}</span>
          </div>
        ) : (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', alignItems: 'flex-end' }}>
            <label className="fld" style={{ flex: '1 1 260px' }}>
              Get monthly site photos and progress on WhatsApp
              <input {...f.inputProps('follow-err')} />
            </label>
            <button type="button" className="btn btn-gold" onClick={() => void f.submit()}>
              Send me updates
            </button>
            {f.error && (
              <span id="follow-err" className="err" style={ERROR_STYLE} role="alert">
                {f.error}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Brochure → "Send me the brochure" (gated by WhatsApp or email). */
export function BrochureForm() {
  const v = useProjectView();
  const p = v.data.project;
  const f = useContactForm(v.brochure, v.setBrochure, (contact) =>
    submitCapture('brochure', { fields: { contact }, context: { projectId: p.id } }),
  );
  if (v.brochure.done) {
    return (
      <div role="status" className="ctxbox" style={{ fontSize: '14px' }}>
        {'Brochure sent. An advisor will follow up in case you have questions. Reference '}
        <strong className="t-gold">{v.brochure.reference}</strong>.
      </div>
    );
  }
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px', alignItems: 'flex-end' }}>
      <label className="fld" style={{ flex: '1 1 240px' }}>
        WhatsApp or email *
        <input {...f.inputProps('brochure-err')} />
      </label>
      <button type="button" className="btn btn-gold" onClick={() => void f.submit()}>
        Send me the brochure
      </button>
      {f.error && (
        <span id="brochure-err" className="err" style={ERROR_STYLE} role="alert">
          {f.error}
        </span>
      )}
    </div>
  );
}
