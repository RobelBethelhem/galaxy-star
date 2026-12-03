'use client';
// The top bar's gold "Invite user" (design/CrmReports.dc.html) and its dialog, which the design doesn't draw (an
// approved addition, `data-qa-extra`, built from the screen's own classes: `.card`, `.sel`, `.btn`): full name, email,
// role and team → POST /api/crm/users (Super Admin; src/server/crm/users-api.ts), which creates the account, emails a
// 72-hour link and audits it. Field errors show under their fields; success shows in the dialog, and the users table
// refreshes behind it. `/admin/reports?invite=1` opens it directly.
import { useRouter } from 'next/navigation';
import { useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Option, UserActionResult } from '@/lib/crm/reports';

const SCRIM: CSSProperties = {
  position: 'fixed',
  inset: '0',
  zIndex: 60,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  padding: '16px',
  background: 'rgb(var(--r-7-12-31) / .72)',
};
const FIELD: CSSProperties = {
  display: 'flex',
  flexDirection: 'column',
  gap: '6px',
  fontSize: '12px',
  fontWeight: '700',
  color: 'var(--k-C9D0E6)',
};
const INPUT: CSSProperties = { width: '100%', height: '44px', fontSize: '14px' };
const ERROR: CSSProperties = { color: 'var(--k-FF9C9C)', fontWeight: '600' };

type Errors = Partial<Record<'name' | 'email' | 'role' | 'teamId', string>>;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const noop = () => () => {};

export function InviteUser({
  roles,
  teams,
  open: initiallyOpen = false,
}: {
  roles: Option[];
  teams: Option[];
  open?: boolean;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(initiallyOpen);
  const [form, setForm] = useState({ name: '', email: '', role: '', teamId: '' });
  const [errors, setErrors] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; message: string } | null>(null);
  const link = useRef<HTMLAnchorElement>(null);
  const dialog = useRef<HTMLFormElement>(null);
  const id = useId();

  // The dialog is portalled into the `.crm` root (its theme tokens), once the page is hydrated.
  const hydrated = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  const root = hydrated ? document.querySelector('.crm') : null;
  useEffect(() => {
    if (!open) return;
    dialog.current?.querySelector<HTMLElement>('input, button')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      if (e.key !== 'Tab' || !dialog.current) return;
      const items = [...dialog.current.querySelectorAll<HTMLElement>('input, select, button:not([disabled])')];
      const first = items[0];
      const last = items.at(-1);
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, result?.ok]);

  function close() {
    setOpen(false);
    setErrors({});
    setResult(null);
    link.current?.focus();
  }
  function again() {
    setForm({ name: '', email: '', role: '', teamId: '' });
    setErrors({});
    setResult(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const local: Errors = {};
    if (!form.name.trim()) local.name = 'Enter the person’s full name.';
    if (!EMAIL.test(form.email.trim())) local.email = 'Enter a valid email address.';
    if (!form.role) local.role = 'Choose a role.';
    setErrors(local);
    setResult(null);
    if (Object.keys(local).length) {
      dialog.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      return;
    }
    setBusy(true);
    try {
      const res = await fetch('/api/crm/users', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...form, teamId: form.teamId || null }),
      });
      const body = (await res.json().catch(() => null)) as UserActionResult | null;
      if (body?.ok) {
        setResult({ ok: true, message: body.message });
        router.refresh();
      } else {
        setErrors(body && !body.ok ? (body.errors ?? {}) : {});
        setResult({
          ok: false,
          message:
            body?.message ??
            (res.status === 403 ? 'Only a Super Admin can invite users.' : 'The invitation wasn’t sent: try again.'),
        });
        if (body && !body.ok && body.error === 'email_failed') router.refresh();
      }
    } catch {
      setResult({ ok: false, message: 'The invitation wasn’t sent: check your connection and try again.' });
    } finally {
      setBusy(false);
    }
  }

  const field = (key: 'name' | 'email', label: string, type: string, auto: string) => (
    <label style={FIELD}>
      {label}
      <input
        className="sel"
        style={INPUT}
        type={type}
        name={key}
        autoComplete={auto}
        value={form[key]}
        aria-invalid={errors[key] ? 'true' : undefined}
        aria-describedby={errors[key] ? `${id}-${key}` : undefined}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
      {errors[key] && (
        <span id={`${id}-${key}`} style={ERROR}>
          {errors[key]}
        </span>
      )}
    </label>
  );

  return (
    <>
      <a
        ref={link}
        className="btn btn-gold"
        href="/admin/reports?invite=1"
        aria-haspopup="dialog"
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
          e.preventDefault();
          setOpen(true);
        }}
      >
        Invite user
      </a>
      {open &&
        root &&
        createPortal(
          <div
            style={SCRIM}
            data-qa-extra="invite"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget && !busy) close();
            }}
          >
            <form
              ref={dialog}
              className="card"
              role="dialog"
              aria-modal="true"
              aria-labelledby={`${id}-h`}
              noValidate
              onSubmit={submit}
              style={{ width: 'min(480px, 100%)', maxHeight: 'calc(100vh - 32px)', overflow: 'auto' }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <h2 id={`${id}-h`} className="ct">
                  Invite user
                </h2>
                <span className="sub" style={{ lineHeight: '1.5' }}>
                  They get an email with a link to choose a password, valid for 72 hours. Super Admins and Sales
                  Managers also set up 2-step login when they first sign in.
                </span>
              </div>
              {result?.ok ? (
                <>
                  <p role="status" style={{ margin: '0', color: 'var(--k-4BE39A)', fontWeight: '700' }}>
                    {result.message}
                  </p>
                  <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-ghost" onClick={again}>
                      Invite someone else
                    </button>
                    <button type="button" className="btn btn-gold" onClick={close}>
                      Done
                    </button>
                  </div>
                </>
              ) : (
                <>
                  {field('name', 'Full name', 'text', 'name')}
                  {field('email', 'Email', 'email', 'email')}
                  <label style={FIELD}>
                    Role
                    <select
                      className="sel"
                      style={INPUT}
                      name="role"
                      value={form.role}
                      aria-invalid={errors.role ? 'true' : undefined}
                      aria-describedby={errors.role ? `${id}-role` : undefined}
                      onChange={(e) => setForm({ ...form, role: e.target.value })}
                    >
                      <option value="">Choose a role…</option>
                      {roles.map((r) => (
                        <option key={r.value} value={r.value}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                    {errors.role && (
                      <span id={`${id}-role`} style={ERROR}>
                        {errors.role}
                      </span>
                    )}
                  </label>
                  <label style={FIELD}>
                    Team (optional)
                    <select
                      className="sel"
                      style={INPUT}
                      name="teamId"
                      value={form.teamId}
                      onChange={(e) => setForm({ ...form, teamId: e.target.value })}
                    >
                      <option value="">No team</option>
                      {teams.map((x) => (
                        <option key={x.value} value={x.value}>
                          {x.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {result && (
                    <p role="alert" style={{ ...ERROR, margin: '0' }}>
                      {result.message}
                    </p>
                  )}
                  <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                    <button type="button" className="btn btn-ghost" onClick={close} disabled={busy}>
                      Cancel
                    </button>
                    <button type="submit" className="btn btn-gold" disabled={busy}>
                      {busy ? 'Sending…' : 'Send invitation'}
                    </button>
                  </div>
                </>
              )}
            </form>
          </div>,
          root,
        )}
    </>
  );
}
