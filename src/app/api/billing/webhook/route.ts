import { processEvent } from '@/lib/billing/service';
import { verifySignature } from '@/lib/billing/stripe';

export const runtime='nodejs';
export async function POST(request:Request) {
  if (process.env.PERSISTENCE_MODE!=='postgres' || process.env.AUTH_MODE==='operator') return new Response(null,{status:404});
  const reader=request.body?.getReader();
  if (!reader) return new Response(null,{status:400});
  const chunks:Uint8Array[]=[];
  let size=0;
  for (;;) {
    const {value,done}=await reader.read();
    if (done) break;
    size+=value.length;
    if (size>1048576) { await reader.cancel(); return new Response(null,{status:413}); }
    chunks.push(value);
  }
  const raw=Buffer.concat(chunks);
  if (!verifySignature(raw,request.headers.get('stripe-signature'))) return new Response(null,{status:400});
  try {
    const event=JSON.parse(raw.toString('utf8'));
    if (event?.livemode!==false) return new Response(null,{status:400});
    await processEvent(event);
    return Response.json({received:true});
  } catch { return new Response(null,{status:503}); }
}
