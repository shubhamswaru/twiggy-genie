import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Dish, User } from '@prisma/client';
import { z } from 'zod';
import { Database } from './db';

const decimal = z.string().regex(/^(?:\d+|\d*\.\d+)$/).transform(Number);
export const filters = z.strictObject({
  cuisine: z.string().trim().min(1).optional(),
  veg: z.enum(['true','false']).optional(),
  maxPrice: decimal.pipe(z.number().max(2147483647)).optional(),
  minRating: decimal.pipe(z.number().min(0).max(5)).optional(),
  maxEta: decimal.pipe(z.number().int().nonnegative()).optional()
});
export const coordinates = z.strictObject({
  lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180)
});
const centers: Record<string, [number, number]> = {
  bengaluru: [12.9716,77.5946], mumbai: [19.076,72.8777], delhi: [28.6139,77.209],
  hyderabad: [17.385,78.4867], chennai: [13.0827,80.2707], pune: [18.5204,73.8567]
};
export function deliveryPoint(user: Pick<User,'city'|'lat'|'lng'>) {
  if (user.lat !== null && user.lng !== null) return {lat:user.lat,lng:user.lng,source:'address_pin'};
  const center = centers[user.city.toLowerCase()];
  if (!center) throw new BadRequestException('Unsupported delivery city');
  return {lat:center[0],lng:center[1],source:'city_center'};
}
export function travel(from: {lat:number,lng:number}, to: {lat:number,lng:number}) {
  const radians = Math.PI / 180;
  const haversine = Math.sin((to.lat-from.lat)*radians/2)**2 +
    Math.cos(from.lat*radians)*Math.cos(to.lat*radians)*Math.sin((to.lng-from.lng)*radians/2)**2;
  const distance = 12742 * Math.asin(Math.sqrt(Math.min(1,haversine)));
  return {distanceKm: Math.round(distance*1000)/1000, travelMinutes: Math.ceil(distance*60/25)};
}
const aliases:Record<string,string> = {groundnut:'peanut',milk:'dairy',soya:'soy',
  cashew:'tree_nut',almond:'tree_nut',walnut:'tree_nut',pistachio:'tree_nut',hazelnut:'tree_nut',
  prawn:'shellfish',shrimp:'shellfish'};
export function allergenKey(value:string) {
  const key=value.trim().toLowerCase().replace(/[\s-]+/g,'_').replace(/s$/,'');
  return aliases[key] ?? key;
}
export function eligible(user: Pick<User,'diet'|'allergens'>, dish: Dish) {
  const blocked = new Set(user.allergens.map(allergenKey));
  if (blocked.has('nut')) {blocked.add('peanut');blocked.add('tree_nut');}
  if (dish.allergens.some(a=>blocked.has(allergenKey(a)))) return false;
  switch (user.diet) {
    case 'jain': return dish.veg_type === 'veg' && dish.jain_friendly;
    case 'veg': return dish.veg_type === 'veg';
    case 'eggetarian': return dish.veg_type === 'egg' || dish.veg_type === 'veg';
    case 'nonveg': return true;
  }
}
@Injectable()
export class Catalogue {
  constructor(private readonly db: Database) {}

  async search(userId: string, query: z.infer<typeof filters>) {
    const user = await this.db.user.findUniqueOrThrow({where:{id:userId}});
    const point = deliveryPoint(user);
    const rows = await this.db.restaurant.findMany({
      omit:{description:true}, where: {city:{equals:user.city,mode:'insensitive'}, is_open:true,
        cuisine:query.cuisine ? {equals:query.cuisine,mode:'insensitive'} : undefined,
        rating:{gte:query.minRating}},
      include:{dishes:{where:{
        price:{lte:Math.min(2147483647,Math.floor(Math.min(Number(user.budget), query.maxPrice ?? Infinity)))}, veg_type:query.veg === 'true' ? 'veg' : undefined
      },orderBy:{id:'asc'}}}, orderBy:{id:'asc'}
    });
    return rows.flatMap(({dishes,...restaurant}) => {
      const route = travel(restaurant,point);
      const matches = dishes.filter(d => eligible(user,d)).map(d => ({
        ...d, etaMinutes:d.prep_minutes + route.travelMinutes
      })).filter(d => query.maxEta === undefined || d.etaMinutes <= query.maxEta);
      return matches.length ? [{...restaurant,...route,locationSource:point.source,matchingDishes:matches}] : [];
    });
  }

  async menu(userId: string, id: string) {
    const user = await this.db.user.findUniqueOrThrow({where:{id:userId}});
    const restaurant = await this.db.restaurant.findUnique({where:{id},omit:{description:true},include:{dishes:{orderBy:{id:'asc'}}}});
    if (!restaurant) throw new NotFoundException();
    const point = deliveryPoint(user);
    const {dishes,...info} = restaurant;
    const route = travel(info,point);
    return {...info,...route,locationSource:point.source,dishes:dishes.map(d => ({
      ...d, etaMinutes:d.prep_minutes+route.travelMinutes, matchesProfile:eligible(user,d)
    }))};
  }

  async setLocation(userId: string, pin: z.infer<typeof coordinates>) {
    return this.db.user.update({where:{id:userId},data:pin,select:{lat:true,lng:true}});
  }
}

