import { Prisma } from "@prisma/client";

// These expressions use the shop-scoped Customer join in the recovery readers.
function contactField(snapshot: Prisma.Sql, legacy: Prisma.Sql) {
  return Prisma.sql`CASE
    WHEN c.id IS NULL THEN NULL
    WHEN r."checkoutContactSnapshot" IS NULL THEN ${legacy}
    ELSE ${snapshot}
  END`;
}

export const contactFirstName = contactField(Prisma.sql`r."checkoutContactSnapshot"->>'firstName'`, Prisma.sql`c."firstName"`);
export const contactLastName = contactField(Prisma.sql`r."checkoutContactSnapshot"->>'lastName'`, Prisma.sql`c."lastName"`);
export const contactEmail = contactField(Prisma.sql`r."checkoutContactSnapshot"->>'email'`, Prisma.sql`c.email`);
export const contactNamesAndEmail = Prisma.sql`
  ${contactFirstName} AS "firstName", ${contactLastName} AS "lastName",
  ${contactEmail} AS email
`;

export const contactPhone = contactField(Prisma.sql`r."checkoutContactSnapshot"->>'phone'`, Prisma.sql`(
  SELECT CASE WHEN count(DISTINCT p.phone) = 1 THEN min(p.phone)
              WHEN count(*) = 0 THEN c.phone END
  FROM commerce."CustomerPhone" p
  WHERE p."customerId" = c.id AND p."endedAt" IS NULL
)`);
