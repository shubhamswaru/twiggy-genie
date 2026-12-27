import {Body, CanActivate, Controller, ExecutionContext, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Query, Req, UseGuards} from '@nestjs/common';
import type {Request} from 'express';
import {z} from 'zod';
import {Auth, parse} from './auth';
import {Catalogue, coordinates, filters} from './catalogue';
import {Checkout} from './checkout';

type AuthRequest = Request & {userId:string};
@Injectable()
export class CommerceGuard implements CanActivate {
  constructor(private readonly auth: Auth) {}
  async canActivate(ctx: ExecutionContext) {
    const req = ctx.switchToHttp().getRequest<AuthRequest>();
    req.userId = (await this.auth.principal(req.headers.authorization)).userId;
    return true;
  }
}

@Controller('api')
@UseGuards(CommerceGuard)
export class CommerceController {
  constructor(private readonly catalogue: Catalogue, private readonly checkout: Checkout) {}

  @Get('restaurants')
  search(@Req() req: AuthRequest,@Query() query: unknown) {
    return this.catalogue.search(req.userId,parse(filters,query));
  }
  @Get('restaurants/:id/menu')
  menu(@Req() req: AuthRequest,@Param('id') id: string) { return this.catalogue.menu(req.userId,id); }

  @Put('profile/delivery-location')
  location(@Req() req: AuthRequest,@Body() body: unknown) {
    return this.catalogue.setLocation(req.userId,parse(coordinates,body));
  }

  @Get('cart')
  cart(@Req() req: AuthRequest) { return this.checkout.view(req.userId); }

  @Put('cart/items/:id')
  item(@Req() req: AuthRequest,@Param('id') id: string,@Body() body: unknown) {
    const {quantity, replaceDishId,...limits} = parse(z.strictObject({quantity:z.number().int().min(0).max(99),
      replaceDishId:z.string().min(1).optional(),maxTotal:z.number().nonnegative().max(9999999999.99).multipleOf(0.01).optional(),
      avoidAllergens:z.array(z.string().trim().min(1).max(120)).max(100).optional(),diet:z.enum(['veg','jain','eggetarian','nonveg']).optional()}).refine(value => !value.replaceDishId || value.quantity > 0),body);
    return this.checkout.setItem(req.userId,id,quantity,replaceDishId,limits);
  }

  @Post('orders/preview')
  preview(@Req() req: AuthRequest,@Body() body:unknown) {
    const {confirmationId}=parse(z.strictObject({confirmationId:z.uuid().optional()}),body ?? {});
    return this.checkout.preview(req.userId,confirmationId);
  }

  @Post('orders')
  place(@Req() req: AuthRequest, @Body() body: unknown) {
    const {confirmationId} = parse(z.strictObject({confirmationId:z.uuid()}),body);
    return this.checkout.place(req.userId,confirmationId);
  }

  @Get('orders/:id')
  track(@Req() req: AuthRequest,@Param('id',ParseUUIDPipe) id: string) { return this.checkout.track(req.userId,id); }

  @Post('orders/:id/cancel')
  cancel(@Req() req: AuthRequest,@Param('id',ParseUUIDPipe) id: string) { return this.checkout.cancel(req.userId,id); }
}


