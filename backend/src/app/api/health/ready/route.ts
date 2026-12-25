import { timingSafeEqual } from 'node:crypto';
import { getDatabase } from '@/lib/database/client';
import { getPersistenceMode } from '@/lib/database/config';

export const dynamic='force-dynamic';
export const runtime='nodejs';

export async function GET(request:Request) {
  const secret=process.env.READINESS_TOKEN;
  const actual=Buffer.from(request.headers.get('authorization') || '');
  const expected=Buffer.from('Bearer '+(secret || ''));
  const respond=(status:number)=>new Response(null,{status,headers:{'Cache-Control':'no-store'}});
  if (!secret || secret.length<32 || actual.length!==expected.length || !timingSafeEqual(actual,expected)) return respond(401);
  try {
    if (getPersistenceMode() !== 'postgres') return respond(503);
    // Verify the deployed schema and a usable connection, without returning tenant records.
    await getDatabase().$queryRaw`SELECT w."deletedAt", b."periodEnd"
      FROM "Workspace" w LEFT JOIN "BillingAccount" b ON b."workspaceId"=w.id LIMIT 0`;
    return respond(204);
  } catch { return respond(503); }
}
