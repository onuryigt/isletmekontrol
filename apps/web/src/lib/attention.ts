/**
 * Genel bakıştaki "Dikkat isteyenler" satırlarının cümleleri. Sunucu yalnız
 * yapılandırılmış veriyi verir; para ve saat cihazın biçimiyle burada yazılır.
 * Her cümle ne olduğunu, nerede olduğunu ve ne kadar olduğunu söyler.
 */
import type { AttentionItem, AttentionSeverity } from '../api/types';
import type { Status } from '../components/ui';
import { fmtDateTime, fmtDay, fmtDuration, fmtMoneyWhole, fmtPct, timeOf } from './format';

export interface AttentionText {
  /** Satırın cümlesi; şube adı ayrıca gösterilir. */
  text: string;
  /** Bağlantının yazısı, fiille başlar. */
  action: string;
}

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

/** Bugünse yalnız saat, değilse gün ve saat. */
function whenOf(iso: string, now: Date): string {
  const d = new Date(iso);
  return d.toDateString() === now.toDateString() ? timeOf(d) : fmtDateTime(d);
}

/** "2026-12-15" takvim günü ya da tam zaman → "Sal 15 Ara". */
function calendarDay(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return fmtDay(m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : value);
}

export function attentionText(item: AttentionItem, now = new Date()): AttentionText {
  const d = item.data;
  switch (item.kind) {
    case 'COUNT_DIFF': {
      // Sayım farkı TL olarak gelir; kuruşa çevirip yuvarlak yazılır.
      const diff = num(d.cashDifference);
      const amount = fmtMoneyWhole(Math.abs(diff) * 100);
      const who = str(d.countedBy);
      const what = diff < 0 ? `Kasa sayımında ${amount} açık var` : `Kasa sayımında ${amount} fazla var`;
      return { text: who ? `${what}, sayan ${who}` : what, action: 'Sayımı incele' };
    }
    case 'SALES_BEHIND': {
      const net = num(d.net);
      const expected = num(d.expected);
      if (expected > 0) {
        const gap = Math.round(((expected - net) / expected) * 100);
        return {
          text: `Ciro bu saatte beklenenin ${fmtPct(gap, 0)} gerisinde: ${fmtMoneyWhole(net)}, beklenen ${fmtMoneyWhole(expected)}`,
          action: 'Şubeye bak',
        };
      }
      return { text: `Ciro bugünün hedefinin gerisinde: ${fmtMoneyWhole(net)}`, action: 'Şubeye bak' };
    }
    case 'NO_SALES': {
      const last = str(d.lastSaleAt);
      return {
        text: last ? `Kasadan satış gelmiyor, son satış ${whenOf(last, now)}` : 'Kasadan bugün hiç satış gelmedi',
        action: 'Kaynağı kontrol et',
      };
    }
    case 'OPEN_SHIFT': {
      const count = num(d.count);
      const first = str(d.firstStartsAt);
      const applicants = num(d.applicants);
      const head = count === 1 ? '1 açık vardiya kimseye verilmedi' : `${count} açık vardiya kimseye verilmedi`;
      const start = first ? `, ilki ${fmtDay(first)} ${timeOf(first)}` : '';
      const apps = applicants > 0 ? `; ${applicants} başvuru var` : '';
      return { text: `${head}${start}${apps}`, action: applicants > 0 ? 'Başvurulara bak' : 'Vardiyaları aç' };
    }
    case 'MISSING_CLOCK_OUT': {
      const name = str(d.personName) ?? 'Bir kişi';
      const since = str(d.clockInAt);
      const hours = since ? fmtDuration(Math.round((now.getTime() - new Date(since).getTime()) / 60000)) : null;
      return {
        text: since ? `${name} çıkış yapmadı; ${whenOf(since, now)} girişinden beri ${hours} içeride görünüyor` : `${name} çıkış yapmadı`,
        action: 'Kaydı düzelt',
      };
    }
    case 'BREAK_OVER': {
      const name = str(d.personName) ?? 'Bir kişi';
      return { text: `${name} molada, ${num(d.limitMinutes)} dakikalık sınırı ${num(d.overMinutes)} dakika aştı`, action: 'Giriş-çıkışa bak' };
    }
    case 'SHIFT_REQUESTS': {
      const count = num(d.count);
      return { text: count === 1 ? '1 vardiya talebi onay bekliyor' : `${count} vardiya talebi onay bekliyor`, action: 'Talepleri aç' };
    }
    case 'LEAVE_REQUESTS': {
      const count = num(d.count);
      const name = str(d.personName);
      const start = str(d.firstStart);
      const when = start ? `, ${calendarDay(start)} başlıyor` : '';
      return {
        text: count === 1 && name ? `${name} izin istedi${when}` : `${count} izin isteği onay bekliyor`,
        action: 'İzinleri aç',
      };
    }
    case 'STOCK_CRITICAL': {
      const count = num(d.count);
      const name = str(d.productName);
      return {
        text: count === 1 && name ? `${name} kritik seviyenin altında` : `${count} ürün kritik seviyenin altında${name ? `, ilki ${name}` : ''}`,
        action: 'Stok durumuna bak',
      };
    }
    case 'INVOICE_OVERDUE': {
      const pay = num(d.payableCount);
      const rec = num(d.receivableCount);
      const parts = [
        pay ? `${pay} ödenecek faturanın vadesi geçti (${fmtMoneyWhole(num(d.payableAmount))})` : null,
        rec ? `${rec} alacak faturasının vadesi geçti (${fmtMoneyWhole(num(d.receivableAmount))})` : null,
      ].filter(Boolean);
      return { text: parts.join('; ') || 'Vadesi geçen fatura var', action: 'Faturaları aç' };
    }
    case 'INVOICE_AWAITING': {
      const count = num(d.count);
      return { text: count === 1 ? '1 fatura onay bekliyor' : `${count} fatura onay bekliyor`, action: 'Onaya git' };
    }
    case 'POS_LONG_OPEN':
      return { text: num(d.count) + ' adisyon ' + num(d.minutes) + ' dakikadan uzun süredir açık', action: 'Açık adisyonlara bak' };
    case 'POS_NO_SALE':
      return { text: 'Çekmece satışsız ' + num(d.count) + ' kez açıldı', action: 'Kasa geçmişine bak' };
    case 'POS_TREAT_RATE':
      return { text: 'İkram oranı %' + num(d.ratio).toFixed(1) + ' oldu', action: 'İkramları incele' };
    case 'POS_CASH_DIFF':
      return { text: 'Kapanışta ödeme yöntemi veya tutar farkı var', action: 'Kasa farkına bak' };
    case 'POS_STALE': {
      const name = str(d.sourceName) ?? 'Bir kasa kaynağı';
      const mins = typeof d.minutesSince === 'number' ? d.minutesSince : null;
      if (d.state === 'ERROR') return { text: `${name} bağlantısı hata veriyor`, action: 'Kaynağı kontrol et' };
      return {
        text: mins === null ? `${name} kaynağından hiç veri gelmedi` : `${name} kaynağından ${fmtDuration(mins)} veri gelmiyor`,
        action: 'Kaynağı kontrol et',
      };
    }
    default:
      return { text: 'Kontrol edilmesi gereken bir kayıt var', action: 'Aç' };
  }
}

export const SEVERITY_STATUS: Record<AttentionSeverity, Status> = { critical: 'critical', warning: 'behind', info: 'info' };
export const SEVERITY_LABEL: Record<AttentionSeverity, string> = { critical: 'Kritik', warning: 'Dikkat', info: 'Onay bekliyor' };
