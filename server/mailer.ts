// Out-of-band password reset email delivery adapter.
// Only sends email when a real provider is explicitly configured via environment variables.

export interface PasswordResetEmailPayload {
  to: string;
  code: string;
  expiresInMinutes: number;
}

export type PasswordResetEmailSender = (payload: PasswordResetEmailPayload) => Promise<void>;

const SEND_TIMEOUT_MS = 5000;

export function createEnvPasswordResetSender(): PasswordResetEmailSender | null {
  const resendApiKey = process.env.RESEND_API_KEY?.trim() || '';
  const emailFrom = process.env.EMAIL_FROM?.trim() || '';

  if (!resendApiKey || !emailFrom) {
    return null;
  }

  return async ({ to, code, expiresInMinutes }: PasswordResetEmailPayload) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SEND_TIMEOUT_MS);
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: emailFrom,
          to: [to],
          subject: 'Your EMBER password recovery code',
          text: [
            'You requested a password reset for your EMBER account.',
            '',
            `Recovery code: ${code}`,
            `This code expires in ${expiresInMinutes} minutes and can only be used once.`,
            '',
            'If you did not request this, you can safely ignore this email.',
          ].join('\n'),
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`Email provider rejected delivery (${response.status}).`);
      }
    } finally {
      clearTimeout(timer);
    }
  };
}
