import type { Tx } from '../db/prisma.service';
import { openConnectionSecret, sealConnectionSecret } from '../pos-hub/secret';
import type { InvoiceSeller } from './invoice-provider';

const context = 'platform:billing:seller:v1';

export function sealSeller(seller: InvoiceSeller) {
  return sealConnectionSecret(context, seller);
}

export function openSeller(sealed: string) {
  return openConnectionSecret<InvoiceSeller>(context, sealed);
}

export async function billingDefaults(tx: Tx) {
  const [row] = await tx.$queryRaw<{ checkoutOpen: boolean; sellerSealed: string | null }[]>`
    SELECT checkout_open AS "checkoutOpen", seller_sealed AS "sellerSealed" FROM market_billing_defaults()`;
  if (!row) throw new Error('Firma fatura ayarları okunamadı.');
  return row;
}
