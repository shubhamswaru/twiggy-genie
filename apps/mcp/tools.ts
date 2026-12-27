import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const id = z.string().min(1);
const dish = z.object({
  id, restaurant_id:id, name:z.string(), veg_type:z.enum(['veg','egg','nonveg']),
  jain_friendly:z.boolean(), spice_level:z.number().int(), allergens:z.array(z.string()),
  price:z.number(), prep_minutes:z.number(), rating:z.number(), etaMinutes:z.number()
});
const restaurant = z.object({
  id, name:z.string(), city:z.string(), cuisine:z.string(), lat:z.number(), lng:z.number(),
  rating:z.number(), open_hours:z.string(), is_open:z.boolean(), price_band:z.number(),
  distanceKm:z.number(), travelMinutes:z.number(), locationSource:z.enum(['city_center','address_pin'])
});
const line = z.object({dishId:id, name:z.string(), restaurantId:id, unitPrice:z.number(),
  quantity:z.number().int(), subtotal:z.number()});
const cart = z.object({id:z.uuid(), items:z.array(line), total:z.number()});
const preview = cart.extend({confirmationId:z.uuid(), expiresAt:z.iso.datetime(),requiresExtraConfirmation:z.boolean()});
const order = z.object({id:z.uuid(), createdAt:z.iso.datetime(), items:z.array(line), total:z.number(),
  status:z.enum(['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED'])});
const searchResult = z.object({restaurants:z.array(restaurant.extend({matchingDishes:z.array(dish)})),
  nextOffset:z.number().int().nullable()});
const menu = restaurant.extend({dishes:z.array(dish.extend({matchesProfile:z.boolean()}))});

export type CommerceRequest = (path:string, method?:string, body?:unknown) => Promise<unknown>;

async function output(schema:z.ZodObject, result:Promise<unknown>) {
  const data = schema.parse(await result);
  return {structuredContent:data, content:[{type:'text' as const,text:JSON.stringify(data)}]};
}

export function toolsForUser(call:CommerceRequest) {
  const server = new McpServer({name:'twiggy-genie',version:'1.0.0'});
  server.registerTool('search_restaurants',{
    description:'Find open restaurants in your city and eligible dishes. Price (rupees), rating and ETA (minutes) bounds are inclusive.',
    inputSchema:z.strictObject({cuisine:z.string().trim().min(1).optional(),veg:z.boolean().optional(),
      maxPrice:z.number().nonnegative().max(2147483647).optional(),minRating:z.number().min(0).max(5).optional(),
      maxEta:z.number().int().nonnegative().optional(),offset:z.number().int().nonnegative().default(0),
      limit:z.number().int().min(1).max(10).default(3)}),outputSchema:searchResult
  },async ({offset,limit,...filters}) => {
    const query = new URLSearchParams(Object.entries(filters).map(([k,v])=>[k,String(v)]));
    const rows = z.array(z.unknown()).parse(await call('/restaurants?'+query));
    const end = offset+limit;
    return output(searchResult,Promise.resolve({restaurants:rows.slice(offset,end),nextOffset:end<rows.length?end:null}));
  });
  server.registerTool('get_menu',{description:'Read a full restaurant menu with dietary eligibility and ETA.',
    inputSchema:z.strictObject({restaurantId:id}),outputSchema:menu},
    ({restaurantId})=>output(menu,call('/restaurants/'+encodeURIComponent(restaurantId)+'/menu')));
  server.registerTool('add_to_cart',{description:'Set an absolute quantity (default one, zero removes). Optionally replace a previous dish atomically.',
    inputSchema:z.strictObject({dishId:id,quantity:z.number().int().min(0).max(99).default(1),replaceDishId:id.optional(),
      maxTotal:z.number().nonnegative().max(9999999999.99).multipleOf(0.01).optional().describe('Maximum for the entire cart in rupees'),
      avoidAllergens:z.array(z.string().min(1).max(120)).max(100).optional(),diet:z.enum(['veg','jain','eggetarian','nonveg']).optional()}),outputSchema:cart},
    ({dishId,...body})=>output(cart,call('/cart/items/'+encodeURIComponent(dishId),'PUT',body)));
  server.registerTool('view_cart',{description:'Show your current cart and total in rupees.',
    inputSchema:z.strictObject({}),outputSchema:cart},()=>output(cart,call('/cart')));
  server.registerTool('preview_order',{description:'Review your current cart. Show the user these items and total and wait for approval before placing.',
    inputSchema:z.strictObject({confirmationId:z.uuid().optional().describe('For totals above INR 2000, pass the previous ID after the first approval. Show the new preview and ask again before place_order.')}),outputSchema:preview},args=>output(preview,call('/orders/preview','POST',args)));
  server.registerTool('place_order',{description:'Place the reviewed order after user approval, using the latest unexpired confirmation ID.',
    inputSchema:z.strictObject({confirmationId:z.uuid()}),outputSchema:order},
    args=>output(order,call('/orders','POST',args)));
  server.registerTool('track_order',{description:'Get the current status of your order.',
    inputSchema:z.strictObject({orderId:z.uuid()}),outputSchema:order},
    ({orderId})=>output(order,call('/orders/'+orderId)));
  server.registerTool('cancel_order',{description:'Cancel your order while placed or accepted.',
    inputSchema:z.strictObject({orderId:z.uuid()}),outputSchema:order},
    ({orderId})=>output(order,call('/orders/'+orderId+'/cancel','POST')));
  return server;
}
