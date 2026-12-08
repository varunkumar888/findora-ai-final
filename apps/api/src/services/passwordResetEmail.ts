import type { AppConfig } from '../config.js';

export class PasswordResetEmailError extends Error {
  constructor(
    readonly code: 'PROVIDER_NETWORK_ERROR' | 'PROVIDER_REJECTED',
    readonly providerStatus?: number,
  ) {
    super(code);
  }
}

export function isPasswordResetEmailConfigured(config: AppConfig): boolean {
  return Boolean(config.resendApiKey && config.emailFrom && config.appBaseUrl);
}

export async function sendPasswordResetEmail(
  config: AppConfig,
  recipient: string,
  token: string,
): Promise<void> {
  const { resendApiKey, emailFrom, appBaseUrl } = config;
  if (!resendApiKey || !emailFrom || !appBaseUrl) {
    throw new Error('Password reset email delivery is not configured.');
  }

  const resetUrl = new URL('/auth', appBaseUrl);
  resetUrl.hash = new URLSearchParams({ resetToken: token }).toString();
  const resetLink = resetUrl.toString();
  const escapedResetLink = resetLink.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  let response: Response;

  try {
    response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: emailFrom,
        to: [recipient],
        subject: 'Reset your Findora AI password',
        text: `Use this link within 15 minutes to reset your Findora AI password:\n\n${resetLink}\n\nIf you did not request this, ignore this message.`,
        html: `<p>Use this link within 15 minutes to reset your Findora AI password:</p><p><a href="${escapedResetLink}">Reset your password</a></p><p>If you did not request this, ignore this message.</p>`,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new PasswordResetEmailError('PROVIDER_NETWORK_ERROR');
  }

  if (!response.ok) {
    throw new PasswordResetEmailError('PROVIDER_REJECTED', response.status);
  }
}
