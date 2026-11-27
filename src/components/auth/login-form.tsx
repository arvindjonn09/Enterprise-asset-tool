'use client';

import Link from 'next/link';
import { AuthFormShell } from '@/components/auth/auth-form-shell';

export function LoginForm({ microsoftEnabled }: { microsoftEnabled: boolean }) {
  return <AuthFormShell
    brandName="Asset Management"
    backgroundImage
    title="Sign in"
    subtitle="Access your organisation’s asset workspace."
    endpoint="/api/auth/login"
    submitLabel="Sign in"
    getPayload={(formData) => ({
      email: String(formData.get('email') ?? ''),
      password: String(formData.get('password') ?? ''),
    })}
  >
    {microsoftEnabled && <><Link className="microsoft-login" href="/api/auth/microsoft/start">Sign in with Microsoft</Link>
      <div className="auth-divider"><span>or use the emergency local account</span></div></>}
    <label>Email<input name="email" type="email" autoComplete="email" required /></label>
    <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
    <Link href="/forgot-password">Forgot your password?</Link>
  </AuthFormShell>;
}
