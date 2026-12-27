import {cookies} from 'next/headers';
import {z} from 'zod';
import {loadProfile} from '../../actions';
import {connectGenie} from '../../../genie/mcp';
import {decode,encode} from '../../../genie/state';
import {runTurn} from '../../../genie/turn';
import type {Event} from '../../../genie/types';

export const runtime='nodejs';
export async function POST(req:Request) {
  const origin=req.headers.get('origin');
  const publicOrigin=process.env.GENIE_WEB_ORIGIN || new URL(req.url).protocol+'//'+req.headers.get('host');
  if(origin && origin!==publicOrigin) return new Response(null,{status:403});
  const token=(await cookies()).get('twiggy_session')?.value;
  if(!token) return new Response(null,{status:401});
  const data=z.strictObject({message:z.string().trim().min(1).max(1200),state:z.string().max(24000).optional()})
    .safeParse(await req.json().catch(()=>null));
  if(!data.success) return new Response(null,{status:400});
  let previous;
  try {previous=decode(data.data.state,token);} catch {return new Response(null,{status:400});}
  const profile=await loadProfile();
  if(!profile) return new Response(null,{status:401});
  const encoder=new TextEncoder();
  return new Response(new ReadableStream({
    async start(controller) {
      function emit(event:Event) {controller.enqueue(encoder.encode(JSON.stringify(event)+'\n'));}
      let mcp:Awaited<ReturnType<typeof connectGenie>> | undefined;
      try {
        mcp=await connectGenie(token);
        const state=await runTurn(data.data.message,previous,mcp.call,emit,profile.budget);
        emit({type:'done',state:encode(state,token)});
      } catch {
        if(!req.signal.aborted) emit({type:'error',text:'I couldn’t finish that turn. Ask to view your cart before retrying.'});
      } finally {await mcp?.close();controller.close();}
    }
  }),{headers:{'Content-Type':'application/x-ndjson','Cache-Control':'no-store','X-Accel-Buffering':'no'}});
}



