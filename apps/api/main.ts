import 'reflect-metadata';
import { Catalogue } from './catalogue';
import { Checkout } from './checkout';
import { CommerceGuard, CommerceController } from './commerce-controller';
import { Simulator } from './simulator';
import { Body, Controller, Get, Headers, HttpCode, Module, Patch, Post } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { rateLimit } from 'express-rate-limit';
import type { Request, Response, NextFunction } from 'express';
import { Auth, evalProfile, login, parse, patchProfile, signup } from './auth';
import { Database, OwnedRecords } from './db';

@Controller('api')
class M1Controller {
  constructor(private readonly auth: Auth) {}

  @Post('eval/token') @HttpCode(200)
  eval(@Body() body: unknown) { return this.auth.create(parse(evalProfile, body)); }

  @Post('auth/signup')
  register(@Body() body: unknown) {
    const { email, password, profile } = parse(signup, body);
    return this.auth.create(profile, {email, password});
  }

  @Post('auth/login') @HttpCode(200)
  login(@Body() body: unknown) {
    const account = parse(login, body);
    return this.auth.authenticate(account.email, account.password);
  }

  @Post('auth/logout') @HttpCode(204)
  async logout(@Headers('authorization') header?: string) {
    await this.auth.revoke((await this.auth.principal(header)).digest);
  }

  @Get('profile')
  async profile(@Headers('authorization') header?: string) {
    return this.auth.profile((await this.auth.principal(header)).userId);
  }

  @Patch('profile')
  async update(@Body() body: unknown, @Headers('authorization') header?: string) {
    return this.auth.profile((await this.auth.principal(header)).userId, parse(patchProfile, body));
  }
}

@Module({controllers: [M1Controller, CommerceController], providers: [Database, OwnedRecords, Auth, Catalogue, Checkout, CommerceGuard, Simulator]})
class ApiModule {}

export async function createApp() {
  const app = await NestFactory.create(ApiModule, { logger: ['warn', 'error'] });
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/api/auth/login', rateLimit({windowMs: 60000, limit: 30}));
  app.use('/api/auth/signup', rateLimit({windowMs: 60000, limit: 15}));
  app.enableShutdownHooks();
  return app;
}

if (require.main === module)
  createApp().then(app => app.listen(Number(process.env.PORT ?? 4001)));


