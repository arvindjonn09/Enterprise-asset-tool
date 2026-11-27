'use client';

import Link from 'next/link';
import { AuthFormShell } from '@/components/auth/auth-form-shell';

export function ForgotPasswordForm() {
  return <AuthFormShell
    title="Forgot your password?"
    subtitle="Enter your account email. If an eligible account exists, we’ll send a password reset link."
    endpoint="/api/auth/reset-password"
    submitLabel="Send reset link"
    getPayload={(formData) => ({ action: 'request', email: String(formData.get('email') ?? '') })}
  >
    <label>Email<input name="email" type="email" autoComplete="email" required maxLength={254} /></label>
    <Link href="/login">Back to sign in</Link>
  </AuthFormShell>;
}
