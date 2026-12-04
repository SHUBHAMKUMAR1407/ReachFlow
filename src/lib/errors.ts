/** Read error details only after narrowing an untrusted thrown value. */
export function errorDetails(error: unknown) {
  const record = typeof error === 'object' && error !== null ? error as Record<string, unknown> : {};
  const response = typeof record.response === 'object' && record.response !== null
    ? record.response as Record<string, unknown> : {};
  return {
    message: typeof record.message === 'string' ? record.message : 'Unknown error',
    code: typeof record.code === 'string' || typeof record.code === 'number' ? record.code : undefined,
    status: typeof record.status === 'number' ? record.status : undefined,
    responseStatus: typeof response.status === 'number' ? response.status : undefined,
  };
}
