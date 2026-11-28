'use client';

import { AuthFormShell } from '@/components/auth/auth-form-shell';

export function ResetPasswordForm({ token }: { token: string }) {
  return <AuthFormShell
    title="Reset Your Password"
    subtitle="Choose a new password for your Asset Management account. If your account is pending setup, complete activation using your setup link and this new password."
    endpoint="/api/auth/reset-password"
    submitLabel="Reset password"
    successRedirect="/login"
    getPayload={(formData) => ({
      token,
      newPassword: String(formData.get('newPassword') || ''),
      confirmPassword: String(formData.get('confirmPassword') || ''),
    })}
  >
    <label>New password<input name="newPassword" type="password" autoComplete="new-password" required minLength={12} autoFocus /></label>
    <label>Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" required minLength={12} /></label>
  </AuthFormShell>;
}
