import { Injectable, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class Database extends PrismaClient implements OnModuleDestroy {
  async onModuleDestroy() { await this.$disconnect(); }
}

// All callers must supply the user resolved from the authenticated session.
@Injectable()
export class OwnedRecords {
  constructor(private readonly db: Database) {}

  async cart(userId: string, id: string) {
    const cart = await this.db.cart.findFirst({ where: { id, userId } });
    if (!cart) throw new NotFoundException();
    return cart;
  }

  async order(userId: string, id: string) {
    const order = await this.db.order.findFirst({ where: { id, userId } });
    if (!order) throw new NotFoundException();
    return order;
  }
}
