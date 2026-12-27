'use client';
import {useState,useRef} from 'react';
import type {FormEvent} from 'react';
import type {Cart,Event} from '../../genie/types';
type Turn={user:string;reply:string;tools:string[]};
export default function Chat({initialCart}:{initialCart:Cart|null}) {
  const [cart,setCart]=useState(initialCart),[turns,setTurns]=useState<Turn[]>([]),[draft,setDraft]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState('');
  const state=useRef(''),lock=useRef(false);
  function update(fn:(t:Turn)=>Turn) {setTurns(list=>list.map((t,i)=>i===list.length-1?fn(t):t));}
  async function send(e:FormEvent) {
    e.preventDefault(); const message=draft.trim();if(!message || lock.current)return;
    lock.current=true;setBusy(true);setError('');setDraft('');
    setTurns(t=>[...t,{user:message,reply:'',tools:[]}]);
    try {
      const response=await fetch('/api/genie',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({message,state:state.current})});
      if(!response.ok || !response.body) throw new Error(response.status===401?'Sign in again to continue.':'Unable to connect to Genie.');
      const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer='',finished=false;
      for(;;) {
        const {value,done}=await reader.read(); if(done)break;
        buffer+=value;
        const lines=buffer.split('\n');buffer=lines.pop()!;
        for(const line of lines) {
          const event:Event=JSON.parse(line);
          if(event.type==='text') update(t=>({...t,reply:t.reply+event.text}));
          if(event.type==='tool') update(t=>({...t,tools:[...t.tools,event.name]}));
          if(event.type==='cart') setCart(event.cart);
          if(event.type==='done') {state.current=event.state;finished=true;}
          if(event.type==='error') throw new Error(event.text);
        }
      }
      if(!finished) throw new Error('Connection interrupted. Check your cart before retrying.');
    } catch(err) {state.current='';setError(err instanceof Error?err.message:'Unable to finish this turn.');}
    finally {lock.current=false;setBusy(false);}
  }
  return <div className="genie-grid"><section className="conversation"><h1>Order with Genie</h1>
    {!turns.length && <p>What would you like to eat?</p>}
    <div role="log" aria-live="polite">{turns.map((turn,i)=><article key={i}>
      <p className="user-said">{turn.user}</p>
      {turn.tools.length>0 && <details><summary>Tool activity ({turn.tools.length})</summary><ol>{turn.tools.map((t,j)=><li key={j}>{t.replaceAll('_',' ')}</li>)}</ol></details>}
      <p className="genie-said">{turn.reply}</p></article>)}</div>
    {error && <p role="alert">{error}</p>}
    <form onSubmit={send}><label htmlFor="message">Message Genie</label><div className="composer">
      <input id="message" autoComplete="off" maxLength={1200} value={draft} onChange={e=>setDraft(e.target.value)} placeholder="Ask for a dish or change your cart"/>
      <button disabled={busy || !draft.trim()}>{busy?'Working…':'Send'}</button></div></form></section>
    <aside><h2>Your cart</h2>{!cart?<p>Cart unavailable.</p>:!cart.items.length?<p>Your cart is empty.</p>:<>
      <ul>{cart.items.map(i=><li key={i.dishId}><span>{i.quantity} × {i.name}</span><strong>₹{i.subtotal}</strong></li>)}</ul>
      <div className="cart-total"><span>Total</span><strong>₹{cart.total}</strong></div></>}</aside></div>;
}

