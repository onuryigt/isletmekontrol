import type { Tx } from '../db/prisma.service';

/**
 * Hesap verisi dışa aktarımına (gizlilik) giren sadakat ve e-Belge kayıtları
 * (55. aşama). Sadakat üyesinin telefonu kişisel veridir ve dışa aktarıma
 * girer; telefon özeti ve SMS kodunun özeti girmez. e-Belge entegratör parolası (şifreli) ve
 * gelen e-Faturanın ham XML'i dışa aktarıma girmez (XML'in okunmuş bilgileri
 * ve kalemleri girer).
 */
export async function loyaltyExport(tx: Tx) {
  const members = await tx.loyaltyMember.findMany({ orderBy: [{ businessId: 'asc' }, { createdAt: 'asc' }] });
  return {
    programs: await tx.loyaltyProgram.findMany({ orderBy: { createdAt: 'asc' } }),
    // Puan kazandıran ve ödül verilen ürün seçiminin bütün sürümleri.
    scopes: await tx.loyaltyScope.findMany({ orderBy: [{ businessId: 'asc' }, { validFrom: 'asc' }] }),
    branchPrograms: await tx.loyaltyBranchProgram.findMany({ orderBy: { startedAt: 'asc' } }),
    branchWallets: await tx.loyaltyBranchWallet.findMany({ orderBy: [{ branchId: 'asc' }, { memberId: 'asc' }] }),
    tiers: await tx.loyaltyTierSet.findMany({ orderBy: { createdAt: 'asc' } }),
    members: members.map(({ phoneHash: _hash, ...m }) => m),
    // Doğum günü, doğum yılı ve cinsiyet (üye verdiyse).
    profiles: await tx.mobileMemberProfile.findMany({ orderBy: { memberId: 'asc' } }),
    transactions: await tx.loyaltyTransaction.findMany({ orderBy: { createdAt: 'asc' } }),
    // SMS ödül kodları: ne zaman istendiği ve kullanıldığı; kodun özeti girmez.
    redeemCodes: await tx.loyaltyRedeemCode.findMany({ orderBy: { createdAt: 'asc' }, omit: { codeHash: true } }),
  };
}

export async function einvoiceExport(tx: Tx) {
  const settings = await tx.eInvoiceSettings.findMany({ orderBy: { createdAt: 'asc' } });
  return {
    settings: settings.map(({ secretSealed, ...s }) => ({ ...s, hasSecret: !!secretSealed })),
    incoming: await tx.incomingEInvoice.findMany({ orderBy: [{ businessId: 'asc' }, { issueDate: 'asc' }], omit: { xml: true }, include: { lines: { orderBy: { sortOrder: 'asc' } } } }),
    lineMatches: await tx.invoiceLineMatch.findMany({ orderBy: { createdAt: 'asc' } }),
  };
}
