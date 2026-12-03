'use client';
/** @jsxImportSource @/lib/copy */
// Careers (About.dc.html `#careers` and its `.mdl` dialog): each role's "Apply" button and "Send an open application →"
// open the application dialog, which the page renders after its footer (SitePage `overlays`), as the design does.
// The dialog has the design's fields (name, email or phone, link to a CV or LinkedIn), its check ("Add your name and
// an email or phone number."), then "Application received." once POST /api/leads stored a `job_application` (an
// `applications` row for HR, not a lead: the API returns `reference: null`, and the design's confirmation shows none).
// The role is sent as context (`roleId`, job_roles.id); an open application has none.
//
// Keyboard (the design does not manage focus): focus moves to the dialog's close button, Tab stays inside, Escape
// closes, and focus returns to the button that opened it (useDialog). Lenis stops while it is open, as in the design.
// What the visitor typed is kept while the page is open (the design's state), the error and confirmation are not.
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { getLenis } from '@/components/site/chrome/stores';
import { useDialog } from '@/components/site/properties/use-dialog';
import { submitCapture } from '@/lib/capture-client';
import { applyTitle } from '@/lib/site/about';
import { captureErrorMessage, isReachable } from '@/lib/site/form-errors';

/** The open dialog: a role (job_roles.id and title) or the open application (`roleId` null); null when closed. */
type Opened = { roleId: number | null; title: string | null } | null;

let opened: Opened = null;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const setOpened = (next: Opened) => {
  opened = next;
  if (next) getLenis()?.stop();
  else getLenis()?.start();
  listeners.forEach((l) => l());
};
const close = () => setOpened(null);

/** A role's "Apply" button (`.role .btn`). */
export function ApplyButton({ roleId, title }: { roleId: number; title: string }) {
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      aria-label={`Apply for ${title}`}
      onClick={() => setOpened({ roleId, title })}
    >
      Apply
    </button>
  );
}

/** "Send an open application →" (a `lnk` button, the design's inline reset). */
export function OpenApplicationButton() {
  return (
    <button
      type="button"
      className="lnk"
      onClick={() => setOpened({ roleId: null, title: null })}
      style={{
        background: 'none',
        border: '0',
        cursor: 'pointer',
        padding: '0',
        minHeight: '0',
        fontSize: '15px',
      }}
    >
      Send an open application →
    </button>
  );
}

const MISSING = 'Add your name and an email or phone number.';
type Fields = { name: string; contact: string; cvUrl: string };

/** The application dialog, rendered while a role or the open application is chosen. */
export function CareersDialog() {
  const current = useSyncExternalStore(
    subscribe,
    () => opened,
    () => null,
  );
  const [fields, setFields] = useState<Fields>({ name: '', contact: '', cvUrl: '' });
  // Leaving the page with the dialog open (the browser's back button) closes it, and Lenis runs again.
  useEffect(
    () => () => {
      if (opened) setOpened(null);
    },
    [],
  );
  if (!current) return null;
  return <Dialog title={applyTitle(current.title)} roleId={current.roleId} fields={fields} setFields={setFields} />;
}

function Dialog({
  title,
  roleId,
  fields,
  setFields,
}: {
  title: string;
  roleId: number | null;
  fields: Fields;
  setFields: (update: (f: Fields) => Fields) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, close, '.box2 .icon-btn');
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<{ fields: Record<string, string>; text: string } | null>(null);
  const [done, setDone] = useState(false);
  const busy = useRef(false);
  const [sending, setSending] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const contactRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const doneRef = useRef<HTMLButtonElement>(null);

  const okName = fields.name.trim().length > 1;
  const okContact = isReachable(fields.contact);
  const missing = tried && !(okName && okContact);
  const error = missing ? MISSING : (serverError?.text ?? null);
  const bad = (field: keyof Fields, ok = true) => (tried && !ok) || !!serverError?.fields[field];

  // Once sent, the form (and its focused button) is gone: keep focus inside the dialog, on its "Done".
  useEffect(() => {
    if (done) doneRef.current?.focus();
  }, [done]);

  /** A field's new value; a refusal from the server no longer applies once the visitor edits the form. */
  const edit = (key: keyof Fields) => (e: { target: { value: string } }) => {
    const value = e.target.value;
    setFields((f) => ({ ...f, [key]: value }));
    if (serverError) setServerError(null);
  };

  const submit = async () => {
    if (busy.current) return;
    if (!(okName && okContact)) {
      setTried(true);
      setServerError(null);
      (okName ? contactRef : nameRef).current?.focus();
      return;
    }
    busy.current = true;
    setSending(true);
    setServerError(null);
    const res = await submitCapture('job_application', {
      fields: {
        name: fields.name.trim(),
        contact: fields.contact.trim(),
        cvUrl: fields.cvUrl.trim() || undefined,
      },
      context: roleId ? { roleId } : undefined,
    });
    busy.current = false;
    setSending(false);
    if (res.ok) {
      setDone(true);
    } else if (res.errors) {
      const errs = res.errors;
      setServerError({ fields: errs, text: Object.values(errs)[0] ?? captureErrorMessage(undefined) });
      (errs.name ? nameRef : errs.contact ? contactRef : urlRef).current?.focus();
    } else setServerError({ fields: {}, text: captureErrorMessage(res.error) });
  };

  return (
    <div ref={ref} className="mdl" role="dialog" aria-modal="true" aria-label="Apply">
      <button type="button" className="scrim" tabIndex={-1} aria-label="Close" onClick={close} />
      <div className="box2" data-lenis-prevent="1">
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', alignItems: 'center' }}>
          <strong className="disp" style={{ fontSize: '20px', fontWeight: '400' }}>
            {title}
          </strong>
          <button type="button" className="icon-btn" aria-label="Close" onClick={close}>
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {!done ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <label className="fld">
              Full name *
              <input
                ref={nameRef}
                type="text"
                autoComplete="name"
                className={bad('name', okName) ? 'bad' : undefined}
                aria-invalid={bad('name', okName) || undefined}
                aria-describedby={error ? 'apply-err' : undefined}
                value={fields.name}
                onChange={edit('name')}
                placeholder="Your name"
              />
            </label>
            <label className="fld">
              Email or phone *
              <input
                ref={contactRef}
                type="text"
                className={bad('contact', okContact) ? 'bad' : undefined}
                aria-invalid={bad('contact', okContact) || undefined}
                aria-describedby={error ? 'apply-err' : undefined}
                value={fields.contact}
                onChange={edit('contact')}
                placeholder="you@example.com"
              />
            </label>
            <label className="fld">
              Link to CV or LinkedIn
              <input
                ref={urlRef}
                type="url"
                className={bad('cvUrl') ? 'bad' : undefined}
                aria-invalid={bad('cvUrl') || undefined}
                aria-describedby={error ? 'apply-err' : undefined}
                value={fields.cvUrl}
                onChange={edit('cvUrl')}
                placeholder="https://"
              />
            </label>
            {error && (
              <span id="apply-err" className="err" role="alert">
                {error}
              </span>
            )}
            <button
              type="button"
              className="btn btn-gold"
              onClick={() => void submit()}
              aria-busy={sending || undefined}
            >
              Send application
            </button>
          </div>
        ) : (
          <div
            role="status"
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              gap: '12px',
              padding: '12px 0',
            }}
          >
            <div className="okring" style={{ width: '72px', height: '72px' }}>
              <svg
                width="32"
                height="32"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M5 12l5 5L20 7" />
              </svg>
            </div>
            <strong>Application received.</strong>
            <span className="t-body" style={{ fontSize: '14px', lineHeight: '1.6' }}>
              Our people team replies within five working days.
            </span>
            <button ref={doneRef} type="button" className="btn btn-ghost btn-sm" onClick={close}>
              Done
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
