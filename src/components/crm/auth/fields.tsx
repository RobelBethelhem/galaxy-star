// Form pieces for the sign-in screens, from the CRM's classes: `.inp` inputs, `.btn` buttons, `.alert` messages.
// Every input has a visible label; inputs and buttons are 44 px tall (touch targets).
import { useId, type InputHTMLAttributes, type ReactNode } from 'react';

export const formStyle = { display: 'flex', flexDirection: 'column', gap: 16 } as const;

/** A labelled input; the hint is linked with aria-describedby (so it isn't part of the field's name). */
export function Field({
  label,
  hint,
  id,
  ...input
}: { label: string; hint?: ReactNode } & InputHTMLAttributes<HTMLInputElement>) {
  const auto = useId();
  const inputId = id ?? auto;
  const hintId = hint ? `${inputId}-hint` : undefined;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <label htmlFor={inputId} style={{ fontSize: 13, fontWeight: 700, color: 'var(--k-C9D0E6)' }}>
        {label}
      </label>
      <input
        id={inputId}
        aria-describedby={hintId}
        className="inp"
        style={{ height: 44, fontSize: 15, width: '100%', boxSizing: 'border-box' }}
        {...input}
      />
      {hint && (
        <span id={hintId} style={{ fontSize: 12, color: 'var(--k-A3ACC6)', lineHeight: 1.5 }}>
          {hint}
        </span>
      )}
    </div>
  );
}

export function Submit({ pending, children }: { pending: boolean; children: ReactNode }) {
  return (
    <button type="submit" className="btn btn-gold" disabled={pending} aria-busy={pending} style={{ minHeight: 44 }}>
      {pending ? 'Please wait…' : children}
    </button>
  );
}

export function FormError({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <div className="alert warn" role="alert">
      {message}
    </div>
  );
}

export function FormNotice({ children }: { children: ReactNode }) {
  return (
    <div className="alert ok" role="status">
      {children}
    </div>
  );
}

export const linkStyle = { fontSize: 13, fontWeight: 700 } as const;
