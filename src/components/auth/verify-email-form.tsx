'use client';

import { AuthFormShell } from '@/components/auth/auth-form-shell';

export function VerifyEmailForm({ token }: { token: string }) {
  return <AuthFormShell
    title="Verify Your Account"
    subtitle="Enter the temporary password supplied by your administrator. You’ll create your permanent password next."
    endpoint="/api/auth/verify-email"
    submitLabel="Verify and continue"
    successRedirect="/change-password"
    getPayload={(formData) => ({ token, temporaryPassword: String(formData.get('temporaryPassword') || '') })}
  >
    <input name="token" type="hidden" value={token} readOnly />
    <label>Temporary Password<input name="temporaryPassword" type="password" autoComplete="current-password" required autoFocus /></label>
  </AuthFormShell>;
}
