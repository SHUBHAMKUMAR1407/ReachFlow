import { AuthForm } from '@/components/auth/AuthForm';
export const dynamic = 'force-dynamic';
export default function RegisterPage() {
  return <AuthForm mode="register" googleEnabled={Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET)} />;
}
