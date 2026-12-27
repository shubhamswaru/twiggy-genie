import {mcpUrl} from './origins';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';
export async function connectGenie(token:string) {
  const client=new Client({name:'twiggy-genie-web',version:'1.0.0'});
  const endpoint=new URL(mcpUrl());
  await client.connect(new StreamableHTTPClientTransport(endpoint,{requestInit:{headers:{Authorization:'Bearer '+token}}}));
  return {close:()=>client.close(),async call<T>(name:string,args:Record<string,unknown>={}):Promise<T>{
    const result=await client.callTool({name,arguments:args});
    if(result.isError) throw new Error(result.content instanceof Array ? String(result.content[0]?.text || 'Tool failed') : 'Tool failed');
    if(!result.structuredContent) throw new Error('Missing MCP result');
    return result.structuredContent as T;
  }};
}


