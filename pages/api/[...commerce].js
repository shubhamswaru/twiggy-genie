import {createApp} from '../../dist/main';
let application;
export const config={api:{bodyParser:false,externalResolver:true}};
export default async function commerce(req,res){
  application ??= createApp().then(async app=>{
    await app.init();
    return app.getHttpAdapter().getInstance();
  }).catch(error=>{application=undefined;throw error;});
  (await application)(req,res);
}
