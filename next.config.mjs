export default {
  serverExternalPackages:['@nestjs/common','@nestjs/core','@nestjs/platform-express','@prisma/client','@modelcontextprotocol/sdk','express-rate-limit'],
  outputFileTracingIncludes:{'/api/*':['./node_modules/.pnpm/@prisma+client*/node_modules/.prisma/client/*']},
  async rewrites(){return [{source:'/mcp',destination:'/api/mcp'}];}
};
