import {createHmac,timingSafeEqual} from 'node:crypto';
import type {State} from './types';
function sign(payload:string,token:string) {
  return createHmac('sha256',token).update('twiggy-genie-turn-v1:'+payload).digest('base64url');
}
export function encode(state:State,token:string) {
  const payload=Buffer.from(JSON.stringify(state)).toString('base64url');
  return payload+'.'+sign(payload,token);
}
export function decode(value:string|undefined,token:string):State {
  if(!value) return {};
  const parts=value.split('.');
  const expected=Buffer.from(sign(parts[0],token));
  const actual=Buffer.from(parts[1] || '');
  if(parts.length!==2 || actual.length!==expected.length || !timingSafeEqual(actual,expected)) throw new Error('Invalid chat state');
  return JSON.parse(Buffer.from(parts[0],'base64url').toString());
}

