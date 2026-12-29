import { prisma } from "@huglead/db";

export async function everyStoredWord(): Promise<string> {
  const tables = await prisma.$queryRaw<Array<{ name: string }>>`
    SELECT name FROM sqlite_master WHERE type = 'table'
  `;
  const rows = await Promise.all(
    tables
      .filter(({ name }) => !/^(?:_|d1_|sqlite_)/u.test(name))
      .map(async ({ name }) => prisma.$queryRawUnsafe(`SELECT * FROM "${name}"`)),
  );

  return JSON.stringify(rows);
}
