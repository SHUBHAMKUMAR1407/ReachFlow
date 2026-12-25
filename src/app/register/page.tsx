import { googleSetup } from '@/lib/google/config';
import { AuthForm } from '@/components/auth/AuthForm';
export const dynamic = 'force-dynamic';
export default function RegisterPage() {
  return <AuthForm mode="register" googleEnabled={googleSetup().configured} />;
}
