export type Line = {dishId:string;name:string;restaurantId:string;quantity:number;unitPrice:number;subtotal:number};
export type Cart = {id:string;items:Line[];total:number};
export type Dish = {id:string;name:string;restaurant_id:string;price:number;spice_level:number;veg_type:string;allergens:string[];etaMinutes:number;matchesProfile?:boolean};
export type Plan = {action:'find'|'add'|'quantity'|'remove'|'swap'|'cart'|'preview'|'track'|'cancel'|'clarify';
  target?:string; replacement?:string; quantity?:number; maxPrice?:number; maxEta?:number; cuisine?:string;
  diet?:'veg'|'jain'|'eggetarian'|'nonveg'; vegetarian?:boolean; spicy?:boolean; avoid?:string[]; question?:string;orderId?:string};
export type Option = {id:string;label:string};
export type State = {question?:string;request?:string;pending?:{id:string;expires:string;extra?:boolean};lastOrder?:string;
  choice?:{plan:Plan;field:'target'|'replacement';options:Option[]}};
export type Usage = {type:'usage';model:string;input:number|null;output:number|null};
export type Event = Usage| {type:'tool';name:string}|{type:'text';text:string}|{type:'cart';cart:Cart}|
  {type:'done';state:string}|{type:'error';text:string};



