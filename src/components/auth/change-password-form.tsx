'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ProductBrand } from '@/components/shared/product-brand';

export function ChangePasswordForm() {
  const router = useRouter();
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setStatus('');

    const formData = new FormData(event.currentTarget);
    try {
      const response = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          newPassword: formData.get('newPassword'),
          confirmPassword: formData.get('confirmPassword'),
        }),
      });
      const result = await response.json().catch(() => ({}));

      if (!response.ok) {
        setStatus(result.error || 'Unable to change password.');
        return;
      }

      setStatus(result.message || 'Password changed.');
      const firstLoginWelcome = new URLSearchParams(window.location.search).get('firstLoginWelcome') === '1';
      router.replace(firstLoginWelcome ? '/welcome' : result.redirectTo || '/login');
    } catch {
      setStatus('Unable to reach the server. Check your connection and try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-panel">
        <ProductBrand />
        <div className="auth-heading">
          <h1>Create your password</h1>
          <p>Choose a permanent password for your Asset Management account.</p>
        </div>
        <form className="auth-form" onSubmit={submit}>
          <label>New password<input name="newPassword" type="password" autoComplete="new-password" required minLength={12} autoFocus /></label>
          <label>Confirm new password<input name="confirmPassword" type="password" autoComplete="new-password" required minLength={12} /></label>
          <button className="primary" disabled={saving}>{saving ? 'Saving...' : 'Change Password'}</button>
        </form>
        {status && <p className="auth-status">{status}</p>}
      </section>
    </main>
  );
}
