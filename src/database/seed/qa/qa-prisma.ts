import 'dotenv/config';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { buildPostgresUrl } from '@config/database-url.util';

/** Tạo PrismaClient + PrismaPg đúng cách seed.ts (phần 11 QA scripts), đóng pool khi xong. */
export async function withPrisma<T>(
  fn: (prisma: PrismaClient) => Promise<T>,
): Promise<T> {
  const pool = new Pool({ connectionString: buildPostgresUrl() });
  const prisma = new PrismaClient({ adapter: new PrismaPg(pool) });
  try {
    return await fn(prisma);
  } finally {
    await prisma.$disconnect();
    await pool.end();
  }
}
