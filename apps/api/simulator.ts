import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { OrderStatus } from '@prisma/client';
import { Database } from './db';

const stages: OrderStatus[] = ['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED'];

@Injectable()
export class Simulator implements OnModuleInit, OnModuleDestroy {
  readonly stepMs = Number(process.env.ORDER_STEP_MS ?? 30000);
  private timer?: NodeJS.Timeout;
  private busy = false;
  private readonly logger = new Logger(Simulator.name);
  constructor(private readonly db: Database) {}

  onModuleInit() {
    if (!Number.isSafeInteger(this.stepMs) || this.stepMs < 100) throw new Error('ORDER_STEP_MS must be an integer >= 100');
    if (process.env.VERCEL) return;
    this.timer = setInterval(() => {
      if (this.busy) return;
      this.busy = true;
      this.advance().catch(error => this.logger.error(error)).finally(() => { this.busy = false; });
    }, Math.min(1000,this.stepMs));
    this.timer.unref();
  }
  onModuleDestroy() { clearInterval(this.timer); }

  async catchUp(userId: string, id: string) {
    if (!process.env.VERCEL) return;
    const now=Date.now();
    const order=await this.db.order.findFirst({where:{id,userId}});
    if(!order?.nextStepAt || order.nextStepAt.getTime()>now) return;
    const index=stages.indexOf(order.status);
    if(index<0) return;
    const elapsed=1+Math.floor((now-order.nextStepAt.getTime())/this.stepMs);
    const status=stages[Math.min(stages.length-1,index+elapsed)];
    await this.db.order.updateMany({where:{id,userId,status:order.status,nextStepAt:order.nextStepAt},
      data:{status,nextStepAt:status==='DELIVERED'?null:new Date(order.nextStepAt.getTime()+elapsed*this.stepMs)}});
  }

  async advance(now = new Date()) {
    const due = await this.db.order.findMany({where:{nextStepAt:{lte:now}},orderBy:{nextStepAt:'asc'},take:250});
    for (const order of due) {
      const index = stages.indexOf(order.status);
      if (!order.nextStepAt || index < 0 || index >= stages.length-1) continue;
      const status = stages[index+1];
      await this.db.order.updateMany({where:{id:order.id,status:order.status,nextStepAt:order.nextStepAt},
        data:{status,nextStepAt:status === 'DELIVERED' ? null : new Date(order.nextStepAt.getTime()+this.stepMs)}});
    }
  }
}

