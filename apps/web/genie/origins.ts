function deploymentOrigin(){
  const hostname=process.env.VERCEL_ENV==='production' ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL;
  return hostname ? 'https://'+hostname : undefined;
}
export function apiOrigin(){return process.env.API_ORIGIN || deploymentOrigin() || 'http://127.0.0.1:4001';}
export function mcpUrl(){return process.env.MCP_URL || (deploymentOrigin() ? deploymentOrigin()+'/mcp' : 'http://127.0.0.1:4002/mcp');}
