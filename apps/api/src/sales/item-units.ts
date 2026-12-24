import { Prisma } from '@prisma/client';
import { FEE_KEY } from '../pos/delivery-fee';

/** Satır adedi (`i`: sale_items). Teslimat ücreti ürün değildir: tutarı sayılır, adedi sayılmaz. */
export const ITEM_UNITS = Prisma.sql`(CASE WHEN i.product_key = ${FEE_KEY} THEN 0 ELSE i.quantity END)`;
