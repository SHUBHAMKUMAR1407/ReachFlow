import { AuthForm } from '@/components/auth/AuthForm';
export const dynamic = 'force-dynamic';
export default function LoginPage() {
  return <AuthForm mode="login" googleEnabled={Boolean(process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET)} />;
}
