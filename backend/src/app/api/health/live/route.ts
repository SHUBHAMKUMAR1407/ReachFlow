/** Cheap process liveness. Dependency availability must never restart all replicas. */
export const dynamic = 'force-dynamic';
export function GET() {
  return new Response(null, { status:204, headers:{'Cache-Control':'no-store'} });
}
