import { publicConfig } from '@/data/api';
import { AuthForm } from '@/components/auth/AuthForm';
export const dynamic = 'force-dynamic';
export default async function LoginPage() {
  return <AuthForm mode="login" googleEnabled={(await publicConfig()).google} />;
}
