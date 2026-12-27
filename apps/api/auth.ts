import { BadRequestException, ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { Database } from './db';

const label = z.string().trim().min(1).max(120);
const address = z.string().trim().min(1).max(600);
export const evalProfile = z.strictObject({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(label).max(100),
  city: label,
  budget: z.number().nonnegative().max(9999999999.99).multipleOf(0.01)
});
const credentials = z.strictObject({
  email: z.email().trim().toLowerCase().max(254),
  password: z.string().min(1).max(256)
});
export const signup = credentials.extend({
  password: z.string().min(12).max(256),
  profile: evalProfile.extend({ address })
});
export const patchProfile = evalProfile.extend({ address }).partial()
  .refine(value => Object.keys(value).length > 0);
export const login = credentials;

export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new BadRequestException('Invalid fields: ' +
    result.error.issues.map(issue => issue.path.join('.') || 'body').join(', '));
  return result.data;
}

function passwordKey(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password, salt, 64,
    { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
    (error, key) => error ? reject(error) : resolve(key)));
}

function issueSession() {
  const token = randomBytes(32).toString('base64url');
  return { token, record: {
    digest: digest(token), expiresAt: new Date(Date.now() + 24 * 3600 * 1000)
  }};
}
const digest = (token: string) => createHash('sha256').update(token).digest('hex');

const selectProfile = {
  id: true, email: true, address: true, city: true, diet: true, allergens: true, budget: true
} as const;

@Injectable()
export class Auth {
  constructor(private readonly db: Database) {}

  async create(profile: z.infer<typeof evalProfile> & { address?: string },
    account?: {email: string, password: string}) {
    let passwordHash: string | undefined;
    if (account) {
      const salt = randomBytes(16).toString('hex');
      passwordHash = salt + '.' + (await passwordKey(account.password, salt)).toString('hex');
    }
    const session = issueSession();
    try {
      await this.db.user.create({ data: {
        ...profile, email: account?.email, passwordHash,
        cart: {create: {}}, sessions: {create: session.record}
      }});
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
        throw new ConflictException('Account already exists');
      throw error;
    }
    return { token: session.token };
  }

  async authenticate(email: string, password: string) {
    const user = await this.db.user.findUnique({ where: {email} });
    const [salt, encoded] = (user?.passwordHash ?? '').split('.');
    const key = await passwordKey(password, salt || 'missing-account');
    if (!user || !encoded || !timingSafeEqual(Buffer.from(encoded, 'hex'), key))
      throw new UnauthorizedException('Invalid credentials');
    const session = issueSession();
    await this.db.session.create({data: {...session.record, userId: user.id}});
    return {token: session.token};
  }

  async principal(header?: string) {
    const token = /^Bearer ([A-Za-z0-9_-]{43})$/i.exec(header ?? '')?.[1];
    if (!token) throw new UnauthorizedException();
    const session = await this.db.session.findUnique({where: {digest: digest(token)}});
    if (!session || session.expiresAt <= new Date()) throw new UnauthorizedException();
    return session;
  }

  async profile(userId: string, data?: z.infer<typeof patchProfile>) {
    const where = { id: userId };
    const result = data ? await this.db.user.update({where, data: {...data,
      ...(data.address !== undefined || data.city !== undefined ? {lat:null,lng:null} : {})}, select: selectProfile}) :
      await this.db.user.findUniqueOrThrow({where, select: selectProfile});
    return {...result, budget: result.budget.toNumber()};
  }

  async revoke(sessionDigest: string) {
    await this.db.session.deleteMany({where: {digest: sessionDigest}});
  }
}

