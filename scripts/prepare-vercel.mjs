import {cp,readFile,writeFile} from 'node:fs/promises';
// Vercel's Next.js integration expects the Next app at the project root.
// Stage the shared web sources without moving the local development app.
for(const dir of ['app','genie']) await cp('apps/web/'+dir,dir,{recursive:true});
await cp('apps/web/postcss.config.mjs','postcss.config.mjs');
const config=JSON.parse(await readFile('apps/web/tsconfig.json','utf8'));
config.include=['next-env.d.ts','.next/types/**/*.ts','app/**/*.ts','app/**/*.tsx','genie/**/*.ts'];
await writeFile('tsconfig.json',JSON.stringify(config,null,2));


