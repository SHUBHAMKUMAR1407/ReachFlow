import 'server-only';

/** Deployment-controlled egress allowlist; users cannot probe arbitrary hosts/ports. */
export function assertTenantEmailHost(host: string, port: number, kind: 'smtp' | 'imap') {
  const allowed = (process.env.TENANT_EMAIL_HOST_ALLOWLIST || '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean);
  if (!allowed.includes(host.toLowerCase()) || !/^[a-z0-9.-]+$/i.test(host) || !(kind === 'smtp' ? [465, 587] : [993]).includes(port)) {
    throw new Error('Email host is not enabled by the deployment administrator');
  }
}
