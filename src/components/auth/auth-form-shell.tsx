'use client';

import { FormEvent, ReactNode, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ProductBrand } from '@/components/shared/product-brand';

type AuthFormShellProps = {
  brandName?: string;
  backgroundImage?: boolean;
  hideHeading?: boolean;
  title: string;
  subtitle: string;
  endpoint: string;
  submitLabel: string;
  successRedirect?: string;
  children: ReactNode;
  getPayload: (formData: FormData) => Record<string, string>;
  afterSuccess?: (result: Record<string, string>) => string | void;
};

export function AuthFormShell({ brandName, backgroundImage = false, hideHeading = false, title, subtitle, endpoint, submitLabel, successRedirect, children, getPayload, afterSuccess }: AuthFormShellProps) {
  const router = useRouter();
  const [status, setStatus] = useState('');
  const [saving, setSaving] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setStatus('');

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(getPayload(new FormData(event.currentTarget))),
    });
    const result = await response.json();
    setSaving(false);

    if (!response.ok) {
      setStatus(result.error || 'Something went wrong.');
      return;
    }

    let redirect = afterSuccess?.(result) || result.redirectTo || successRedirect;
    if (result.welcomeAfterLogin) redirect = result.redirectTo === '/change-password' ? '/change-password?firstLoginWelcome=1' : '/welcome';
    setStatus(result.message || 'Done.');
    if (redirect) router.push(redirect);
  }

  return (
    <main className={backgroundImage ? "auth-shell login-background" : "auth-shell"}>
      <section className="auth-panel">
        <ProductBrand name={brandName} />
        {!hideHeading && <div className="auth-heading"><h1>{title}</h1><p>{subtitle}</p></div>}
        <form className="auth-form" onSubmit={onSubmit}>
          {children}
          <button className="primary" disabled={saving}>{saving ? 'Please wait...' : submitLabel}</button>
        </form>
        {status && <p className="auth-status">{status}</p>}
      </section>
    </main>
  );
}
