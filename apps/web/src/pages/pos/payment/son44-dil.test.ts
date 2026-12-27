import { it } from 'vitest';
import { POS_LANGUAGES } from '../../../lib/posFloor';
import { translate } from '../terminalWords';
const ham = [
 'İşlem kapalı. Kasa farkı yok. Yalnız daha önce alınmış nakdin durumunu bildirin.',
 'Tutar kişiye veya ürüne yazılmadı. Kalanı tutarla kapatın.',
 'Sonuç doğrulanamadı. Para almayın veya iade yapmayın. Yöneticiyle kasa hareketlerini kontrol edin.',
 'Ödemenin sonucu bilinmiyor. Yeniden tahsil etmeyin. Bağlantıyı ve ödeme geçmişini kontrol edin.',
 'Ödeme belirsiz. Tekrar para almayın.',
 'Yalnızca alınmış nakdin durumunu bildirin.',
];
it('dil', () => { for (const l of POS_LANGUAGES) for (const h of ham) { const v = translate(l, h, 'YOK'); console.log('DIL', l, v === 'YOK' || v === h ? 'TURKCE/EN' : 'var', h.slice(0, 40)); } });
