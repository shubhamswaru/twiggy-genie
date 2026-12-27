import {readFile} from 'node:fs/promises';
import {PrismaClient} from '@prisma/client';

const load = async name => JSON.parse(await readFile(new URL('../data/' + name + '.json', import.meta.url), 'utf8'));
const db = new PrismaClient();
try {
  const [restaurants, dishes] = await Promise.all([load('restaurants'), load('dishes')]);
  await db.$transaction(async tx => {
    await tx.restaurant.createMany({data: restaurants, skipDuplicates: true});
    await tx.dish.createMany({data: dishes, skipDuplicates: true});
  });
  console.log('Catalogue seeded from', restaurants.length, 'restaurants and', dishes.length, 'dishes.');
} finally { await db.$disconnect(); }
