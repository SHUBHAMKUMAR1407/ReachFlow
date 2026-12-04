import 'server-only';

export function getPersistenceMode(): 'sheets' | 'postgres' {
  const mode = process.env.PERSISTENCE_MODE || 'sheets';
  if (mode !== 'sheets' && mode !== 'postgres') throw new Error('Invalid persistence configuration');
  return mode;
}
