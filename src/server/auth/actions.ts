'use server';
// Server actions behind the sign-in screens (src/app/(crm-auth)) and the account controls of the CRM shell (sign-out,
// "View as"); the CrmReports users table calls route handlers instead (src/server/crm/users-api.ts). Each returns a
// small state object for useActionState, or redirects. Errors shown to people are generic (never "no such account").
import { headers as nextHeaders } from 'next/headers';
import { redirect } from 'next/navigation';
import QRCode from 'qrcode';
import { audit } from '@/server/audit';
import { clientIp } from '@/server/client-ip';
import { db } from '@/server/db/client';
import { AUTH_MESSAGES, asApiError, getAuth } from './auth';
import { getCrmUser, loginUrl } from './guards';
import { passwordProblem } from './password-policy';
import { isRole, requiresTwoFactor } from './permissions';
import * as staff from './staff';
import { startViewAs, stopViewAs } from './view-as';

const requestHeaders = async () => new Headers(await nextHeaders());
const DASHBOARD = '/admin/dashboard';

/** Only same-site CRM paths are followed after sign-in. */
function safeNext(value: FormDataEntryValue | null): string {
  const s = typeof value === 'string' ? value : '';
  return /^\/admin\/[\w\-./?=&%]*$/.test(s) && !s.includes('//') && !s.startsWith('/admin/login') ? s : DASHBOARD;
}

const field = (form: FormData, name: string, max = 256) => String(form.get(name) ?? '').slice(0, max);
const errorCode = (e: unknown) => asApiError(e)?.code ?? '';
const status = (e: unknown) => asApiError(e)?.status;
const message = (e: unknown) => asApiError(e)?.message ?? '';

function unexpected(e: unknown, where: string): string {
  console.error(`[auth] ${where} failed:`, e instanceof Error ? e.message : e);
  return 'Something went wrong. Please try again.';
}

async function auditSignIn(userId: string, method: 'password' | 'totp' | 'backup_code') {
  await audit(db, {
    actorId: userId,
    action: 'auth.signed_in',
    entity: 'user',
    entityId: userId,
    after: { method },
    ip: clientIp(await requestHeaders()),
  });
}

// ── Sign in ──────────────────────────────────────────────────────────────────────

export type SignInState = { error?: string; email?: string };

export async function signInAction(_prev: SignInState, form: FormData): Promise<SignInState> {
  const email = field(form, 'email', 254).trim();
  const password = field(form, 'password', 256);
  const next = safeNext(form.get('next'));
  if (!email || !password) return { error: 'Enter your email and password.', email };
  let result: Awaited<ReturnType<Awaited<ReturnType<typeof getAuth>>['api']['signInEmail']>>;
  try {
    const auth = await getAuth();
    result = await auth.api.signInEmail({ body: { email, password }, headers: await requestHeaders() });
  } catch (e) {
    if (status(e) === 429) return { error: message(e), email };
    if (status(e) === 401) return { error: AUTH_MESSAGES.invalid, email };
    return { error: unexpected(e, 'sign-in'), email };
  }
  if ('twoFactorRedirect' in result && result.twoFactorRedirect) {
    redirect(
      next === DASHBOARD ? '/admin/login/two-factor' : `/admin/login/two-factor?next=${encodeURIComponent(next)}`,
    );
  }
  if ('user' in result && result.user) await auditSignIn(result.user.id, 'password');
  redirect(next);
}

export type TwoFactorState = { error?: string; restart?: boolean };

/** The second step of sign-in: a code from the authenticator app, or one backup code. */
export async function verifyTwoFactorAction(_prev: TwoFactorState, form: FormData): Promise<TwoFactorState> {
  const backup = form.get('method') === 'backup';
  // Backup codes look like "AbC12-dEf34"; app codes are 6 digits, sometimes typed with a space.
  const code = field(form, 'code', 32).replace(/\s+/g, '');
  const next = safeNext(form.get('next'));
  if (!code) return { error: backup ? 'Enter one of your backup codes.' : 'Enter the 6-digit code.' };
  let userId: string;
  try {
    const auth = await getAuth();
    const headers = await requestHeaders();
    const res = backup
      ? await auth.api.verifyBackupCode({ body: { code }, headers })
      : await auth.api.verifyTOTP({ body: { code }, headers });
    userId = res.user.id;
  } catch (e) {
    const c = errorCode(e);
    if (c === 'INVALID_TWO_FACTOR_COOKIE' || c === 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE') {
      return { error: 'Your sign-in has expired or had too many wrong codes. Sign in again.', restart: true };
    }
    if (c === 'ACCOUNT_TEMPORARILY_LOCKED') {
      return { error: 'Two-step login is locked for 15 minutes after too many wrong codes.', restart: true };
    }
    if (status(e) === 429) return { error: message(e) };
    if (c === 'INVALID_CODE' || c === 'INVALID_BACKUP_CODE' || status(e) === 401) {
      return {
        error: backup
          ? "That backup code didn't work. Each code works once."
          : "That code didn't work. Check that your phone's clock is right and try again.",
      };
    }
    return { error: unexpected(e, 'two-step verification') };
  }
  await auditSignIn(userId, backup ? 'backup_code' : 'totp');
  redirect(next);
}

export async function signOutAction(): Promise<void> {
  try {
    const auth = await getAuth();
    await auth.api.signOut({ headers: await requestHeaders() });
  } catch (e) {
    unexpected(e, 'sign-out');
  }
  redirect('/admin/login');
}

// ── Two-step enrolment ───────────────────────────────────────────────────────────

export type SetupState = {
  step: 'password' | 'verify';
  error?: string;
  qrSvg?: string;
  /** The secret in groups of 4, for typing into an app by hand. */
  secret?: string;
  uri?: string;
  backupCodes?: string[];
};

/**
 * Step 1 (`step=password`): confirms the password and creates a new authenticator secret and backup codes.
 * Step 2 (`step=verify`): the first code from the app switches two-step login on, and the session continues.
 */
export async function twoFactorSetupAction(prev: SetupState, form: FormData): Promise<SetupState> {
  const r = await getCrmUser();
  if (r.status === 'signed-out') redirect(loginUrl('/admin/two-factor/setup'));
  const auth = await getAuth();
  const headers = await requestHeaders();
  if (form.get('step') === 'verify' && prev.step === 'verify') {
    const code = field(form, 'code', 16).replace(/\s+/g, '');
    if (!/^\d{6}$/.test(code)) return { ...prev, error: 'Enter the 6-digit code from your authenticator app.' };
    try {
      await auth.api.verifyTOTP({ body: { code }, headers });
    } catch (e) {
      const c = errorCode(e);
      if (c === 'INVALID_CODE')
        return { ...prev, error: "That code didn't work. Check your phone's clock and try again." };
      if (status(e) === 429) return { ...prev, error: message(e) };
      return { ...prev, error: unexpected(e, 'two-step enrolment') };
    }
    await audit(db, {
      actorId: r.user.actor.id,
      action: 'user.two_factor_enabled',
      entity: 'user',
      entityId: r.user.actor.id,
      ip: r.user.ip,
    });
    redirect(DASHBOARD);
  }
  const password = field(form, 'password', 256);
  if (!password) return { step: 'password', error: 'Enter your password.' };
  try {
    const res = await auth.api.enableTwoFactor({ body: { password }, headers });
    if (!('totpURI' in res) || !res.totpURI) throw new Error('no TOTP URI returned');
    const secret = new URL(res.totpURI).searchParams.get('secret') ?? '';
    const qrSvg = await QRCode.toString(res.totpURI, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
    return {
      step: 'verify',
      qrSvg,
      secret: secret.replace(/(.{4})/g, '$1 ').trim(),
      uri: res.totpURI,
      backupCodes: res.backupCodes ?? [],
    };
  } catch (e) {
    const c = errorCode(e);
    if (c === 'INVALID_PASSWORD' || (status(e) === 400 && /password/i.test(message(e)))) {
      return { step: 'password', error: 'That password is not correct.' };
    }
    if (c === 'TOTP_ALREADY_ENABLED')
      return { step: 'password', error: 'Two-step login is already on for your account.' };
    if (status(e) === 429) return { step: 'password', error: message(e) };
    return { step: 'password', error: unexpected(e, 'two-step setup') };
  }
}

// ── Invitations ──────────────────────────────────────────────────────────────────

export type AcceptState = { error?: string };

export async function acceptInvitationAction(_prev: AcceptState, form: FormData): Promise<AcceptState> {
  const token = field(form, 'token', 128);
  const name = field(form, 'name', 160);
  const password = field(form, 'password', 256);
  if (password !== field(form, 'confirm', 256)) return { error: 'The two passwords are different.' };
  const headers = await requestHeaders();
  const result = await staff.acceptInvitation(db, token, { name, password }, { ip: clientIp(headers) });
  if (!result.ok) return { error: result.message };
  try {
    const auth = await getAuth();
    const res = await auth.api.signInEmail({ body: { email: result.user.email, password }, headers });
    if ('user' in res && res.user) await auditSignIn(res.user.id, 'password');
  } catch (e) {
    unexpected(e, 'sign-in after accepting an invitation');
    redirect('/admin/login');
  }
  redirect(requiresTwoFactor(result.user.role) ? '/admin/two-factor/setup' : DASHBOARD);
}

export type UserActionResult = { ok: true } | { ok: false; error: string; message?: string };

// ── View as (Super Admin, read-only) ─────────────────────────────────────────────

export async function viewAsAction(role: string, userId?: string | null): Promise<UserActionResult> {
  const r = await getCrmUser();
  if (r.status !== 'ok') return { ok: false, error: 'unauthorized' };
  if (!isRole(role)) return { ok: false, error: 'invalid' };
  const res = await startViewAs(db, r.user, { role, userId });
  return res.ok ? { ok: true } : res;
}

export async function stopViewAsAction(): Promise<UserActionResult> {
  const r = await getCrmUser();
  if (r.status !== 'ok') return { ok: false, error: 'unauthorized' };
  return stopViewAs(db, r.user);
}

// ── Password reset ───────────────────────────────────────────────────────────────

export type ResetRequestState = { error?: string; sent?: boolean };

export async function requestResetAction(_prev: ResetRequestState, form: FormData): Promise<ResetRequestState> {
  const email = field(form, 'email', 254).trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: 'Enter your email address.' };
  try {
    const auth = await getAuth();
    await auth.api.requestPasswordReset({ body: { email }, headers: await requestHeaders() });
  } catch (e) {
    if (status(e) === 429) return { error: message(e) };
    return { error: unexpected(e, 'password reset request') };
  }
  return { sent: true };
}

export type ResetState = { error?: string; done?: boolean; invalid?: boolean };

export async function resetPasswordAction(_prev: ResetState, form: FormData): Promise<ResetState> {
  const token = field(form, 'token', 256);
  const password = field(form, 'password', 256);
  if (password !== field(form, 'confirm', 256)) return { error: 'The two passwords are different.' };
  const problem = passwordProblem(password);
  if (problem) return { error: problem };
  try {
    const auth = await getAuth();
    await auth.api.resetPassword({ body: { newPassword: password, token }, headers: await requestHeaders() });
  } catch (e) {
    if (errorCode(e) === 'INVALID_TOKEN' || status(e) === 400) {
      return { error: 'This reset link has expired or was already used. Ask for a new one.', invalid: true };
    }
    if (status(e) === 429) return { error: message(e) };
    return { error: unexpected(e, 'password reset') };
  }
  return { done: true };
}
