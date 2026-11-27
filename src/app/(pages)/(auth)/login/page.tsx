import { LoginForm } from '@/components/auth/login-form';
import { microsoftSsoEnabled } from '@/lib/auth/microsoft-auth';

export default function LoginPage() {
  return <LoginForm microsoftEnabled={microsoftSsoEnabled()} />;
}
