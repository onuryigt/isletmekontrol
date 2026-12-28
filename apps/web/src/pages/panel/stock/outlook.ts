import { t } from '../../../i18n';
import { fmtNumber } from '../../../lib/format';
import type { StockOutlook } from '../../../lib/stock';

/** Kritik ürünün kaç gün yeteceği; bilinmiyorsa nedeni. Sunucu hesaplayamadıysa ya da eskiyse boş. */
export function outlookText(o: StockOutlook | null | undefined, unit: string): string {
  switch (o?.state) {
    case 'DAYS':
      if (o.daysLeft === null) return '';
      return (o.daysLeft < 1 ? t('Bir günden az yeter') : t('Kalan gün: {n}', { n: fmtNumber(o.daysLeft, 1) })) + (o.dailyUse ? ` · ${t('günde {miktar} {birim}', { miktar: fmtNumber(o.dailyUse, 3), birim: unit })}` : '');
    case 'OUT':
      return t('Stok bitti');
    case 'NO_USE':
      return t('Son {n} günde kullanım yok', { n: o.historyDays });
    case 'SHORT_HISTORY':
      return t('Kaç gün yeteceği için kayıt az');
    case 'SALES_NOT_DEDUCTED':
      return t('Bazı satışlar stoktan düşmedi, gün hesaplanamıyor');
    case 'PRODUCTION':
      return t('Üretimde kullanılıyor, gün hesaplanamıyor');
    case 'TRANSFER':
      return t('Depo aktarımı var, gün hesaplanamıyor');
    default:
      return '';
  }
}
