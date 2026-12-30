export type BillingProfileField = 'name' | 'taxId' | 'taxOffice' | 'address' | 'city' | 'email';

/**
 * Fatura kesilebilmesi için eksik alanlar (kural `invoice-draft.ts` buildBuyer ile aynı).
 * Hiç kayıt yoksa türü de bilinmediğinden vergi dairesi sayılmaz.
 */
export function billingProfileGaps(
  p: { partyType: string; name: string; taxId: string; taxOffice: string | null; address: string; city: string; email: string } | null,
): BillingProfileField[] {
  if (!p) return ['name', 'taxId', 'address', 'city', 'email'];
  const corporate = p.partyType === 'CORPORATE';
  const ok: [BillingProfileField, boolean][] = [
    ['name', !!p.name.trim()],
    ['taxId', (corporate ? /^\d{10}$/ : /^\d{11}$/).test(p.taxId.trim())],
    ['taxOffice', !corporate || !!p.taxOffice?.trim()],
    ['address', !!p.address.trim()],
    ['city', !!p.city.trim()],
    ['email', !!p.email.trim()],
  ];
  return ok.filter(([, filled]) => !filled).map(([field]) => field);
}
