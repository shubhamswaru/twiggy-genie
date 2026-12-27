import { createServer } from 'node:http';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { toolsForUser } from './tools';

export function createMcpServer(apiOrigin:string, allowedOrigins:string[] = []) {
  return createServer(async (req,res) => {
    res.setHeader('Cache-Control','no-store');
    const reject = (status:number,message:string) => {
      res.writeHead(status,{'Content-Type':'application/json'});
      res.end(JSON.stringify({jsonrpc:'2.0',id:null,error:{code:-32000,message}}));
    };
    if(req.url !== '/mcp') return reject(404,'Unknown endpoint');
    if(req.headers.origin && !allowedOrigins.includes(req.headers.origin)) return reject(403,'Origin denied');
    const authorization = req.headers.authorization ?? '';
    const challenge = () => {
      res.setHeader('WWW-Authenticate','Bearer realm="twiggy"');
      reject(401,'A valid Twiggy bearer token is required');
    };
    if(!/^Bearer [A-Za-z0-9_-]{43}$/i.test(authorization)) return challenge();
    const upstream = (path:string, method='GET', body?:unknown) =>
      fetch(apiOrigin+'/api'+path,{method,headers:{authorization,'Content-Type':'application/json'},
        body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
    try {
      const auth = await upstream('/profile');
      await auth.body?.cancel();
      if(auth.status === 401) return challenge();
      if(!auth.ok) return reject(503,'Commerce API unavailable');
      if(req.method !== 'POST') {
        res.setHeader('Allow','POST');
        return reject(405,'This stateless MCP endpoint supports POST');
      }
      const server = toolsForUser(async (path,method,body) => {
        const response = await upstream(path,method,body);
        if(!response.ok) {
          const details = await response.json().catch(()=>({}));
          throw new Error(response.status<500 && typeof details.message==='string' ? details.message : 'Commerce request failed');
        }
        return response.json();
      });
      const transport = new StreamableHTTPServerTransport({sessionIdGenerator:undefined});
      res.once('close',()=>{ void server.close(); });
      await server.connect(transport);
      await transport.handleRequest(req,res);
    } catch {
      if(!res.headersSent) reject(503,'MCP request could not be completed');
      else res.end();
    }
  });
}

if(require.main === module) {
  const origins = (process.env.MCP_ALLOWED_ORIGINS ?? '').split(',').map(x=>x.trim()).filter(Boolean);
  createMcpServer(process.env.API_ORIGIN ?? 'http://127.0.0.1:4001',origins)
    .listen(Number(process.env.PORT ?? 4002));
}

