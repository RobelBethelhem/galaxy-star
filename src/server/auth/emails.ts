// The emails of the account flows. Password-reset emails are sent by Better Auth's callback in ./auth.ts.
import 'server-only';
import { sendEmail } from '@/server/email';
import { siteUrl } from './auth';
import { ROLE_LABELS, requiresTwoFactor, type Role } from './permissions';
import { INVITE_TTL_HOURS } from './staff';

export async function sendInvitationEmail(
  invite: { email: string; name: string; token: string },
  role: Role,
  invitedBy: string,
): Promise<void> {
  const link = `${siteUrl()}/admin/invite/${invite.token}`;
  const twoStep = requiresTwoFactor(role)
    ? '\n\nYour role needs two-step login: have an authenticator app (Google Authenticator, Microsoft Authenticator, ' +
      '1Password…) ready on your phone.'
    : '';
  await sendEmail({
    to: invite.email,
    subject: 'Your invitation to the Galaxy Star CRM',
    text:
      `Hello ${invite.name},\n\n${invitedBy} invited you to the Galaxy Star CRM as ${ROLE_LABELS[role]}. ` +
      `Choose your password here within ${INVITE_TTL_HOURS} hours:\n\n${link}${twoStep}\n\n` +
      `If you weren't expecting this, ignore this email.`,
  });
}
