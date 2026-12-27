import {createMcpServer} from '../../dist/mcp/main';
import {apiOrigin} from '../../apps/web/genie/origins';
const server=createMcpServer(apiOrigin(),(process.env.MCP_ALLOWED_ORIGINS??'').split(',').filter(Boolean));
export const config={api:{bodyParser:false,externalResolver:true}};
export default async function mcp(req,res){
  req.url='/mcp';
  await new Promise(resolve=>{
    res.once('finish',resolve);
    res.once('close',resolve);
    server.emit('request',req,res);
  });
}

