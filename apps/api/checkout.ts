import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Diet, Dish, Prisma, Restaurant, User } from '@prisma/client';
import { Database, OwnedRecords } from './db';
import { eligible } from './catalogue';
import { Simulator } from './simulator';

const clearConfirmation = {confirmationId:null,confirmationExpiresAt:null,confirmedItems:null,highValueReviewed:false};
const cartInclude = {items:{include:{dish:{include:{restaurant:true}}},orderBy:{dishId:'asc'}}} as const;
type LoadedCart = Prisma.CartGetPayload<{include:typeof cartInclude}>;
type Tx = Prisma.TransactionClient;
function summary(cart: LoadedCart) {
  const items = cart.items.map(({dish,quantity}) => ({dishId:dish.id,name:dish.name,
    restaurantId:dish.restaurant_id,unitPrice:dish.price,quantity,subtotal:quantity*dish.price}));
  return {id:cart.id,items,total:items.reduce((sum,item) => sum+item.subtotal,0)};
}
function checkDish(user: User, dish: Dish, restaurant: Restaurant) {
  if (!restaurant.is_open) throw new ConflictException('Restaurant is closed');
  if (restaurant.city.toLowerCase() !== user.city.toLowerCase()) throw new ConflictException('Outside delivery city');
  if (!eligible(user,dish)) throw new ConflictException('Dish conflicts with profile');
}

type Limits = {maxTotal?:number;avoidAllergens?:string[];diet?:Diet};
const unrestricted = {maxTotal:null,avoidAllergens:[],requestDiet:null};
const diets: Diet[] = ['jain','veg','eggetarian','nonveg'];

function mergedLimits(cart:LoadedCart, limits:Limits) {
  const existing=cart.maxTotal?.toNumber();
  return {maxTotal:limits.maxTotal === undefined ? existing ?? null : Math.min(existing ?? Infinity,limits.maxTotal),
    avoidAllergens:[...new Set([...cart.avoidAllergens,...(limits.avoidAllergens ?? [])])],
    requestDiet:diets.find(d=>d===cart.requestDiet || d===limits.diet) ?? null};
}

function enforce(cart:LoadedCart,user:User,limits:ReturnType<typeof mergedLimits>) {
  const ceiling=Math.min(user.budget.toNumber(),limits.maxTotal ?? Infinity);
  if(summary(cart).total>ceiling) throw new ConflictException('Cart exceeds the budget of INR '+ceiling);
  for(const {dish} of cart.items) {
    if(!eligible(user,dish) || !eligible({diet:limits.requestDiet ?? 'nonveg',allergens:limits.avoidAllergens},dish))
      throw new ConflictException('Cart conflicts with diet or allergen limits');
  }
}

function requireConfirmation(cart:LoadedCart,id:string) {
  if(cart.confirmationId!==id || !cart.confirmationExpiresAt || cart.confirmationExpiresAt.getTime()<=Date.now()
    || cart.confirmedItems!==JSON.stringify(summary(cart).items))
    throw new ConflictException('Preview the current cart to obtain a valid confirmation ID');
}

@Injectable()
export class Checkout {
  constructor(private readonly db: Database, private readonly owned: OwnedRecords, private readonly simulator: Simulator) {}

  private load(tx: Tx, userId: string) {
    return tx.cart.findUniqueOrThrow({where:{userId},include:cartInclude});
  }

  private async lock(tx: Tx, userId: string) {
    await tx.$queryRaw`SELECT id FROM "Cart" WHERE "userId" = ${userId}::uuid FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR SHARE`;
  }

  async view(userId: string) { return summary(await this.load(this.db,userId)); }

  async setItem(userId: string, dishId: string, quantity: number, replaceDishId?: string, limits:Limits={}) {
    return this.db.$transaction(async tx => {
      await this.lock(tx,userId);
      const cart = await this.load(tx,userId);
      if (replaceDishId && replaceDishId !== dishId) {
        const removed = await tx.cartItem.deleteMany({where:{cartId:cart.id,dishId:replaceDishId}});
        if (!removed.count) throw new ConflictException('Item to replace is absent');
      }
      const key = {cartId:cart.id,dishId};
      if (quantity === 0) {
        await tx.cartItem.deleteMany({where:key});
      } else {
        const dish = await tx.dish.findUnique({where:{id:dishId},include:{restaurant:true}});
        if (!dish) throw new NotFoundException('Unknown dish');
        const user = await tx.user.findUniqueOrThrow({where:{id:userId}});
        checkDish(user,dish,dish.restaurant);
        if (cart.items.some(item => item.dishId !== replaceDishId && item.dish.restaurant_id !== dish.restaurant_id))
          throw new ConflictException('Use one restaurant per cart');
        await tx.cartItem.upsert({where:{cartId_dishId:key},create:{...key,quantity},update:{quantity}});
      }
      const changed=await this.load(tx,userId);
      const merged=mergedLimits(cart,limits);
      if(quantity>0) enforce(changed,await tx.user.findUniqueOrThrow({where:{id:userId}}),merged);
      await tx.cart.update({where:{id:cart.id},data:{...clearConfirmation,...(changed.items.length?merged:unrestricted)}});
      return summary(changed);
    });
  }

  private async readyCart(tx: Tx, userId: string) {
    await this.lock(tx,userId);
    const cart = await this.load(tx,userId);
    if (!cart.items.length) throw new ConflictException('Cart is empty');
    const restaurantId = cart.items[0].dish.restaurant_id;
    await tx.$queryRaw`SELECT id FROM "Restaurant" WHERE id = ${restaurantId} FOR SHARE`;
    const restaurant = await tx.restaurant.findUniqueOrThrow({where:{id:restaurantId}});
    const user = await tx.user.findUniqueOrThrow({where:{id:userId}});
    for (const {dish} of cart.items) checkDish(user,dish,restaurant);
    enforce(cart,user,mergedLimits(cart,{}));
    return cart;
  }

  async preview(userId: string, priorId?:string) {
    return this.db.$transaction(async tx => {
      const cart = await this.readyCart(tx,userId);
      const review = summary(cart);
      const highValue=review.total>2000;
      if(priorId) requireConfirmation(cart,priorId);
      const highValueReviewed=highValue && !!priorId;
      const confirmationId = randomUUID();
      const expiresAt = new Date(Date.now() + 5 * 60_000);
      await tx.cart.update({where:{id:cart.id},data:{confirmationId,highValueReviewed,confirmationExpiresAt:expiresAt,
        confirmedItems:JSON.stringify(review.items)}});
      return {...review,confirmationId,requiresExtraConfirmation:highValue && !highValueReviewed,expiresAt:expiresAt.toISOString()};
    });
  }

  async place(userId: string, confirmationId: string) {
    return this.db.$transaction(async tx => {
      const cart = await this.readyCart(tx,userId);
      const {items,total} = summary(cart);
      requireConfirmation(cart,confirmationId);
      if(total>2000 && !cart.highValueReviewed) throw new ConflictException('Extra confirmation required above INR 2000');
      await tx.cart.update({where:{id:cart.id},data:{...clearConfirmation,...unrestricted}});
      const order = await tx.order.create({data:{userId,items,total,
        nextStepAt:new Date(Date.now()+this.simulator.stepMs)}});
      await tx.cartItem.deleteMany({where:{cartId:cart.id}});
      return order;
    });
  }

  async track(userId: string, id: string) { await this.simulator.catchUp(userId,id); return this.owned.order(userId,id); }

  async cancel(userId: string, id: string) {
    await this.simulator.catchUp(userId,id);
    const result = await this.db.order.updateMany({where:{id,userId,status:{in:['PLACED','ACCEPTED']}},
      data:{status:'CANCELLED',nextStepAt:null}});
    const order = await this.track(userId,id);
    if (!result.count && order.status !== 'CANCELLED') throw new ConflictException('Order is already in preparation or later');
    return order;
  }
}



