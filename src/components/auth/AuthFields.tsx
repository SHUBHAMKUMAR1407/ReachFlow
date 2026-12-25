import { Eye, EyeOff, Globe2 } from 'lucide-react';
import type { ComponentProps } from 'react';

export function AuthInput({ label, id, ...props }: ComponentProps<'input'> & { label: string; id: string }) {
  return <div className="rf-auth-field"><label htmlFor={id}>{label}</label><input {...props} id={id} className={`rf-auth-input ${props.className || ''}`} /></div>;
}

export function PasswordField({ label, visible, onToggle, ...props }: ComponentProps<'input'> & { label: string; visible: boolean; onToggle: () => void }) {
  return <div className="rf-auth-field"><label htmlFor="password">{label}</label><div className="rf-auth-password"><input {...props} id="password" name="password" type={visible ? 'text' : 'password'} className="rf-auth-input" /><button type="button" onClick={onToggle} aria-label={visible ? 'Hide password' : 'Show password'} aria-pressed={visible}>{visible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}</button></div></div>;
}

export function OAuthButton({ loading, onClick }: { loading: boolean; onClick: () => void }) {
  return <div className="rf-auth-oauth"><div className="rf-auth-divider"><span>or continue with</span></div><button type="button" disabled={loading} onClick={onClick} className="rf-auth-oauth-button"><Globe2 size={17} aria-hidden="true" />Continue with Google</button></div>;
}
