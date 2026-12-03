'use client';
// The sign-in screens' forms. They post to server actions (src/server/auth/actions.ts), so they also work before
// hydration; useActionState shows the pending state and the generic error messages. Inputs start empty: no demo
// credentials, no pre-filled logins (checked by `pnpm security:check`).
import { useActionState, useState } from 'react';
import {
  acceptInvitationAction,
  requestResetAction,
  resetPasswordAction,
  signInAction,
  twoFactorSetupAction,
  verifyTwoFactorAction,
  type SetupState,
} from '@/server/auth/actions';
import { Field, FormError, FormNotice, Submit, formStyle, linkStyle } from './fields';
import { MIN_PASSWORD_LENGTH } from '@/server/auth/password-policy';

const passwordHint = `At least ${MIN_PASSWORD_LENGTH} characters. A few unrelated words make a strong, memorable password.`;

export function SignInForm({ next }: { next?: string }) {
  const [state, action, pending] = useActionState(signInAction, {});
  return (
    <form action={action} style={formStyle} noValidate={false}>
      <FormError message={state.error} />
      <input type="hidden" name="next" value={next ?? ''} />
      <Field
        label="Email"
        name="email"
        type="email"
        autoComplete="username"
        required
        defaultValue={state.email ?? ''}
        key={state.email ?? ''}
      />
      <Field label="Password" name="password" type="password" autoComplete="current-password" required />
      <Submit pending={pending}>Sign in</Submit>
      <a href="/admin/reset" style={linkStyle}>
        Forgot your password?
      </a>
    </form>
  );
}

export function TwoFactorForm({ next, backup }: { next?: string; backup: boolean }) {
  const [state, action, pending] = useActionState(verifyTwoFactorAction, {});
  const nextQuery = next ? `next=${encodeURIComponent(next)}` : '';
  return (
    <form action={action} style={formStyle}>
      <FormError message={state.error} />
      <input type="hidden" name="next" value={next ?? ''} />
      <input type="hidden" name="method" value={backup ? 'backup' : 'totp'} />
      {backup ? (
        <Field label="Backup code" name="code" autoComplete="off" spellCheck={false} required />
      ) : (
        <Field
          label="6-digit code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          required
          hint="Open your authenticator app and enter the code shown for Galaxy Star CRM."
        />
      )}
      <Submit pending={pending}>Verify</Submit>
      {state.restart ? (
        <a href="/admin/login" style={linkStyle}>
          Sign in again
        </a>
      ) : (
        <a
          href={`/admin/login/two-factor?${[nextQuery, backup ? '' : 'backup=1'].filter(Boolean).join('&')}`}
          style={linkStyle}
        >
          {backup ? 'Use the code from your app instead' : 'Lost your phone? Use a backup code'}
        </a>
      )}
    </form>
  );
}

export function TwoFactorSetupForm() {
  const [state, action, pending] = useActionState<SetupState, FormData>(twoFactorSetupAction, { step: 'password' });
  if (state.step === 'password') {
    return (
      <form action={action} style={formStyle}>
        <FormError message={state.error} />
        <input type="hidden" name="step" value="password" />
        <Field label="Your password" name="password" type="password" autoComplete="current-password" required />
        <Submit pending={pending}>Continue</Submit>
      </form>
    );
  }
  return (
    <form action={action} style={formStyle}>
      <FormError message={state.error} />
      <input type="hidden" name="step" value="verify" />
      <ol
        style={{
          margin: 0,
          paddingLeft: 18,
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          fontSize: 13,
          lineHeight: 1.55,
        }}
      >
        <li>Scan this code with your authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…).</li>
      </ol>
      <div
        role="img"
        aria-label="QR code for your authenticator app"
        style={{ width: 196, height: 196, padding: 8, borderRadius: 12, background: '#FFFFFF', alignSelf: 'center' }}
        dangerouslySetInnerHTML={{ __html: state.qrSvg ?? '' }}
      />
      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: 'var(--k-C9D0E6)' }}>
        Can&apos;t scan it? Enter this key in the app instead:{' '}
        <code id="totp-secret" style={{ fontSize: 13, fontWeight: 800, wordBreak: 'break-all' }}>
          {state.secret}
        </code>
      </p>
      <BackupCodes codes={state.backupCodes ?? []} />
      <Field
        label="2. Enter the 6-digit code from the app"
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="\d{6}"
        maxLength={6}
        required
      />
      <Submit pending={pending}>Turn on two-step login</Submit>
    </form>
  );
}

function BackupCodes({ codes }: { codes: string[] }) {
  const [copied, setCopied] = useState(false);
  if (!codes.length) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--k-C9D0E6)' }}>Backup codes</span>
      <span style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--k-A3ACC6)' }}>
        Save these somewhere safe now: they are shown only once. Each one signs you in once if you lose your phone.
      </span>
      <ul
        id="backup-codes"
        style={{
          margin: 0,
          padding: 12,
          listStyle: 'none',
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: 6,
          borderRadius: 12,
          border: '1px solid var(--k-26326A)',
          font: '700 13px/1.6 ui-monospace, Consolas, monospace',
        }}
      >
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <button
        type="button"
        className="btn btn-ghost"
        style={{ minHeight: 44 }}
        onClick={() => {
          void navigator.clipboard?.writeText(codes.join('\n')).then(() => setCopied(true));
        }}
      >
        {copied ? 'Copied ✓' : 'Copy backup codes'}
      </button>
    </div>
  );
}

export function AcceptInvitationForm({ token, email, name }: { token: string; email: string; name: string }) {
  const [state, action, pending] = useActionState(acceptInvitationAction, {});
  return (
    <form action={action} style={formStyle}>
      <FormError message={state.error} />
      <input type="hidden" name="token" value={token} />
      <Field label="Email" type="email" value={email} readOnly autoComplete="username" />
      <Field label="Full name" name="name" defaultValue={name} autoComplete="name" required />
      <Field
        label="Choose a password"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={MIN_PASSWORD_LENGTH}
        required
        hint={passwordHint}
      />
      <Field label="Repeat the password" name="confirm" type="password" autoComplete="new-password" required />
      <Submit pending={pending}>Create my account</Submit>
    </form>
  );
}

export function ResetRequestForm() {
  const [state, action, pending] = useActionState(requestResetAction, {});
  if (state.sent) {
    return (
      <FormNotice>
        If an account exists for that address, a reset link is on its way. It works for 60 minutes.
      </FormNotice>
    );
  }
  return (
    <form action={action} style={formStyle}>
      <FormError message={state.error} />
      <Field label="Email" name="email" type="email" autoComplete="username" required />
      <Submit pending={pending}>Send reset link</Submit>
      <a href="/admin/login" style={linkStyle}>
        Back to sign in
      </a>
    </form>
  );
}

export function ResetPasswordForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(resetPasswordAction, {});
  if (state.done) {
    return (
      <div style={formStyle}>
        <FormNotice>Your password has been changed and every other session was signed out.</FormNotice>
        <a className="btn btn-gold" href="/admin/login" style={{ minHeight: 44 }}>
          Sign in
        </a>
      </div>
    );
  }
  return (
    <form action={action} style={formStyle}>
      <FormError message={state.error} />
      {state.invalid ? (
        <a href="/admin/reset" style={linkStyle}>
          Ask for a new reset link
        </a>
      ) : (
        <>
          <input type="hidden" name="token" value={token} />
          <Field
            label="New password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            required
            hint={passwordHint}
          />
          <Field label="Repeat the new password" name="confirm" type="password" autoComplete="new-password" required />
          <Submit pending={pending}>Change password</Submit>
        </>
      )}
    </form>
  );
}
