import Link from 'next/link';
import {cookies} from 'next/headers';
import {redirect} from 'next/navigation';
import {loadProfile} from '../actions';
import {connectGenie} from '../../genie/mcp';
import type {Cart} from '../../genie/types';
import Chat from './chat';
export default async function Genie() {
  const profile=await loadProfile();
  if(!profile) redirect('/');
  const token=(await cookies()).get('twiggy_session')!.value;
  let cart:Cart|null=null;
  let client:Awaited<ReturnType<typeof connectGenie>> | undefined;
  try {client=await connectGenie(token);cart=await client.call<Cart>('view_cart');}
  catch {} finally {await client?.close();}
  return <div className="genie"><div className="genie-nav"><span>Delivery in <strong>{profile.city}</strong></span><Link href="/">Your profile</Link></div>
    <Chat initialCart={cart}/></div>;
}


