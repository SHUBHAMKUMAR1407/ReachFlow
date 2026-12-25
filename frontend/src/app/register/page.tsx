import { publicConfig } from '@/data/api';
import { AuthForm } from '@/components/auth/AuthForm';
export const dynamic = 'force-dynamic';
export default async function RegisterPage() {
  return <AuthForm mode="register" googleEnabled={(await publicConfig()).google} />;
}
