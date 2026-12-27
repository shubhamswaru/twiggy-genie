import {createApp} from '../../dist/main';
let application;
export const config={api:{bodyParser:false,externalResolver:true}};
export default async function commerce(req,res){
  application ??= createApp().then(async app=>{
    await app.init();
    return app.getHttpAdapter().getInstance();
  }).catch(error=>{application=undefined;throw error;});
  // Next adds catch-all path parameters to req.query. Let Express parse the URL
  // so the commerce API receives only the caller's actual filter parameters.
  delete req.query;
  const handler=await application;
  await new Promise(resolve=>{
    res.once('finish',resolve);
    res.once('close',resolve);
    handler(req,res);
  });
}

