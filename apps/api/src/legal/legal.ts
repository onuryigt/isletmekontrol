/**
 * Yasal metinlerin sürümleri. Metinlerin kendisi web uygulamasındadır
 * (apps/web/src/pages/legal). Metin değişince buradaki sürüm de
 * değiştirilir; kayıt olurken kabul edilen sürüm `legal_acceptances`
 * tablosuna yazılır.
 *
 * DİKKAT: Metinler TASLAKTIR; yayına almadan önce avukat incelemesi gerekir.
 */
import type { Tx } from '../db/prisma.service';

export const LEGAL_DOCUMENTS = {
  TERMS: { version: '2026-12-11-taslak', title: 'Kullanım Koşulları', path: '/kullanim-kosullari' },
  PRIVACY_NOTICE: { version: '2026-12-11-taslak', title: 'KVKK Aydınlatma Metni', path: '/kvkk' },
} as const;

export type LegalDocumentKey = keyof typeof LEGAL_DOCUMENTS;

export function legalInfo() {
  return {
    draft: true,
    documents: Object.entries(LEGAL_DOCUMENTS).map(([key, d]) => ({ key, ...d })),
  };
}

/** Kişinin güncel sürümleri kabul ettiğini kaydeder. */
export async function recordLegalAcceptance(tx: Tx, userId: string, ip?: string | null) {
  await tx.legalAcceptance.createMany({
    data: (Object.keys(LEGAL_DOCUMENTS) as LegalDocumentKey[]).map((document) => ({
      userId,
      document,
      version: LEGAL_DOCUMENTS[document].version,
      ip: ip ? ip.slice(0, 64) : null,
    })),
  });
}
