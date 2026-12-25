/**
 * Stok, ürün talebi, tedarikçi karnesi ve kasa sayımı bildirim metinleri.
 * Alıcının dilinde kurulur (`NotificationsService.notifyLocalized` alıcıları
 * dillerine göre gruplar). Türkçede metin eskisiyle bayt bayt aynıdır.
 */
import { t, type Lang } from '../i18n/dictionary';

export interface NoticeText {
  title: string;
  body: string;
}

/** Kritik seviyenin altına düşen ürün. Miktarlar biçimlenmiş gelir. */
export function criticalStockNotice(lang: Lang, c: { product: string; branch: string; total: string; critical: string; unit: string }): NoticeText {
  return {
    title: t(lang, 'Kritik stok: {urun} ({sube})', { urun: c.product, sube: c.branch }),
    body: t(lang, '{urun} kritik seviyenin altına düştü: {miktar} {birim} kaldı (kritik seviye {kritik} {birim}).', {
      urun: c.product,
      miktar: c.total,
      birim: c.unit,
      kritik: c.critical,
    }),
  };
}

/** Ürün talebi onaylandı. `reduced`: miktarı düşürülen satır sayısı. */
export function requestApprovedNotice(lang: Lang, r: { documentNo: string; actor: string; reduced: number }): NoticeText {
  return {
    title: t(lang, 'Ürün talebiniz onaylandı: {belge}', { belge: r.documentNo }),
    body: r.reduced
      ? t(lang, '{ad} onayladı; {sayi} satırda miktar düşürüldü.', { ad: r.actor, sayi: r.reduced })
      : t(lang, '{ad} onayladı. Sevk edilince ayrıca bildirilir.', { ad: r.actor }),
  };
}

/** Ürün talebi reddedildi; gövde yalnız kişi ve gerekçedir (çevrilecek sabit metin yok). */
export function requestRejectedNotice(lang: Lang, r: { documentNo: string; actor: string; reason: string }): NoticeText {
  return {
    title: t(lang, 'Ürün talebiniz reddedildi: {belge}', { belge: r.documentNo }),
    body: `${r.actor}: ${r.reason}`,
  };
}

/** Ürün talebi (kısmen) sevk edildi. */
export function requestShippedNotice(lang: Lang, r: { documentNo: string; transferNo: string; partial: boolean }): NoticeText {
  return {
    title: r.partial
      ? t(lang, 'Ürün talebiniz kısmen sevk edildi: {belge}', { belge: r.documentNo })
      : t(lang, 'Ürün talebiniz sevk edildi: {belge}', { belge: r.documentNo }),
    body: r.partial
      ? t(lang, '{transfer} transferiyle yola çıktı; kalan sonra gönderilecek. Gelince satır satır teslim alın.', { transfer: r.transferNo })
      : t(lang, '{transfer} transferiyle yola çıktı. Gelince satır satır teslim alın.', { transfer: r.transferNo }),
  };
}

/** Tedarikçi karnesi eşiğin altına düştü. Oranlar biçimlenmiş gelir (null: veri yok). */
export function supplierScoreNotice(
  lang: Lang,
  s: { supplier: string | null; score: number; threshold: number | null; grade: string | null; onTime: number | null; fill: number | null; rejected: number | null; priceDeviation: string | null },
): NoticeText {
  const parts = [
    s.onTime === null ? null : t(lang, 'zamanında teslim %{oran}', { oran: s.onTime }),
    s.fill === null ? null : t(lang, 'karşılama %{oran}', { oran: s.fill }),
    s.rejected ? t(lang, 'geri çevrilen mal %{oran}', { oran: s.rejected }) : null,
    s.priceDeviation === null ? null : t(lang, 'ortalama fiyat sapması %{oran}', { oran: s.priceDeviation }),
  ].filter(Boolean);
  return {
    title: t(lang, '{tedarikci} karnesi {puan} puana düştü', { tedarikci: s.supplier ?? t(lang, 'Tedarikçi'), puan: s.score }),
    body: t(lang, 'Son 90 günde puan {puan} (eşik {esik}; not {not}). {ayrinti}.', { puan: s.score, esik: s.threshold, not: s.grade, ayrinti: parts.join(', ') }),
  };
}

/** Kasa sayımında fark; gövde şablon, gün ve kalem farklarıdır (çevrilecek sabit metin yok). */
export function countVarianceNotice(lang: Lang, c: { branch: string; template: string; day: string; diffs: string }): NoticeText {
  return {
    title: t(lang, 'Sayımda fark: {sube}', { sube: c.branch }),
    body: `${c.template} (${c.day}): ${c.diffs}`,
  };
}
