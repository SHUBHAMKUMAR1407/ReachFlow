/** Modes are mutually exclusive: Basic credentials never authorize a user session. */
export function getAuthMode(): 'users' | 'operator' {
  const mode = process.env.AUTH_MODE || (process.env.PERSISTENCE_MODE === 'postgres' ? 'users' : 'operator');
  if (mode !== 'users' && mode !== 'operator') throw new Error('Invalid AUTH_MODE');
  if (mode === 'users' && process.env.PERSISTENCE_MODE !== 'postgres') throw new Error('User authentication requires PostgreSQL');
  return mode;
}
