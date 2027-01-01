/**
 * Genel bakıştaki "Dikkat isteyenler" satırlarının cümleleri. Sunucu yalnız
 * yapılandırılmış veriyi verir; para ve saat cihazın biçimiyle burada yazılır.
 * Her cümle ne olduğunu, nerede olduğunu ve ne kadar olduğunu söyler.
 */
import type { AttentionItem, AttentionSeverity } from '../api/types';
import type { Status } from '../components/ui';
import { fmtDateTime, fmtDay, fmtDuration, fmtMoney, fmtMoneyWhole, fmtPct, timeOf } from './format';
import { t, tx } from '../i18n';
import { signedMoney } from './why';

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
      // Kalem sayısı nakit dışı farkları da içerir. Boş veya sıfır kasa farkı fazlalık değildir.
      const who = str(d.countedBy);
      const diff = num(d.cashDifference);
      const cents = Math.round((Math.abs(diff) + Number.EPSILON) * 100);
      const count = num(d.flagged);
      const template = str(d.templateName)?.trim();
      let what: string;
      if (Number.isSafeInteger(cents) && cents > 0) {
        const amount = cents % 100 ? fmtMoney(cents) : fmtMoneyWhole(cents);
        what = diff < 0 ? t('Kasa sayımında {amount} açık var', { amount }) : t('Kasa sayımında {amount} fazla var', { amount });
      } else {
        const label = Number.isSafeInteger(count) && count > 0 ? t('Farklı kalem') + ' · ' + count : t('Sayım farkı');
        what = template ? template + ' · ' + label : label;
      }
      return { text: who ? t('{what}, sayan {who}', { what, who }) : what, action: t('Sayımı incele') };
    }
    case 'SALES_BEHIND': {
      const net = num(d.net);
      const expected = num(d.expected);
      if (expected > 0) {
        const gap = Math.round(((expected - net) / expected) * 100);
        return {
          text: t('Ciro bu saatte beklenenin {oran} gerisinde: {tutar}, beklenen {beklenen}', { oran: fmtPct(gap, 0), tutar: fmtMoneyWhole(net), beklenen: fmtMoneyWhole(expected) }),
          action: t('Şubeye bak'),
        };
      }
      return { text: t('Ciro bugünün hedefinin gerisinde: {tutar}', { tutar: fmtMoneyWhole(net) }), action: t('Şubeye bak') };
    }
    case 'NO_SALES': {
      const last = str(d.lastSaleAt);
      return {
        text: last ? t('Kasadan satış gelmiyor, son satış {zaman}', { zaman: whenOf(last, now) }) : t('Kasadan bugün hiç satış gelmedi'),
        action: t('Kaynağı kontrol et'),
      };
    }
    case 'OPEN_SHIFT': {
      const count = num(d.count);
      const first = str(d.firstStartsAt);
      const applicants = num(d.applicants);
      const head = count === 1 ? t('1 açık vardiya kimseye verilmedi') : t('{count} açık vardiya kimseye verilmedi', { count });
      const start = first ? t(', ilki {zaman}', { zaman: `${fmtDay(first)} ${timeOf(first)}` }) : '';
      const apps = applicants > 0 ? t('; {applicants} başvuru var', { applicants }) : '';
      return { text: `${head}${start}${apps}`, action: applicants > 0 ? t('Başvurulara bak') : t('Vardiyaları aç') };
    }
    case 'MISSING_CLOCK_OUT': {
      const name = str(d.personName) ?? t('Bir kişi');
      const since = str(d.clockInAt);
      const hours = since ? fmtDuration(Math.round((now.getTime() - new Date(since).getTime()) / 60000)) : null;
      return {
        text: since ? t('{name} çıkış yapmadı; {giris} girişinden beri {hours} içeride görünüyor', { name, giris: whenOf(since, now), hours: hours ?? '' }) : t('{name} çıkış yapmadı', { name }),
        action: t('Kaydı düzelt'),
      };
    }
    case 'BREAK_OVER': {
      const name = str(d.personName) ?? t('Bir kişi');
      return { text: t('{name} molada, {sinir} dakikalık sınırı {fazla} dakika aştı', { name, sinir: num(d.limitMinutes), fazla: num(d.overMinutes) }), action: t('Giriş-çıkışa bak') };
    }
    case 'SHIFT_REQUESTS': {
      const count = num(d.count);
      return { text: count === 1 ? t('1 vardiya talebi onay bekliyor') : t('{count} vardiya talebi onay bekliyor', { count }), action: t('Talepleri aç') };
    }
    case 'LEAVE_REQUESTS': {
      const count = num(d.count);
      const name = str(d.personName);
      const start = str(d.firstStart);
      const when = start ? t(', {gun} başlıyor', { gun: calendarDay(start) }) : '';
      return {
        text: count === 1 && name ? t('{name} izin istedi{when}', { name, when }) : t('{count} izin isteği onay bekliyor', { count }),
        action: t('İzinleri aç'),
      };
    }
    case 'STOCK_CRITICAL': {
      const count = num(d.count);
      const name = str(d.productName);
      return {
        text: count === 1 && name ? t('{name} kritik seviyenin altında', { name }) : name ? t('{count} ürün kritik seviyenin altında, ilki {name}', { count, name }) : t('{count} ürün kritik seviyenin altında', { count }),
        action: t('Stok durumuna bak'),
      };
    }
    case 'INVOICE_OVERDUE': {
      const pay = num(d.payableCount);
      const rec = num(d.receivableCount);
      const parts = [
        pay ? t('{pay} ödenecek faturanın vadesi geçti ({tutar})', { pay, tutar: fmtMoneyWhole(num(d.payableAmount)) }) : null,
        rec ? t('{rec} alacak faturasının vadesi geçti ({tutar})', { rec, tutar: fmtMoneyWhole(num(d.receivableAmount)) }) : null,
      ].filter(Boolean);
      return { text: parts.join('; ') || t('Vadesi geçen fatura var'), action: t('Faturaları aç') };
    }
    case 'INVOICE_AWAITING': {
      const count = num(d.count);
      return { text: count === 1 ? t('1 fatura onay bekliyor') : t('{count} fatura onay bekliyor', { count }), action: t('Onaya git') };
    }
    case 'POS_TILL_OPEN': {
      const hours = num(d.hours);
      const names = str(d.names);
      const warning = hours > 0 ? t('{n} kasa en az {saat} saattir açık', { n: num(d.count), saat: hours })
        : t('Kasa önceki iş gününden açık kaldı.');
      return { text: names ? warning + ' · ' + names : warning, action: t('Kasa geçmişine bak') };
    }
    case 'POS_TILL_CASH':
      return { text: typeof d.amount === 'number' && typeof d.limit === 'number' ? t('Kasada {tutar} nakit birikti, sınır {sinir}', { tutar: fmtMoneyWhole(d.amount), sinir: fmtMoneyWhole(d.limit) }) : t('Kasada biriken nakit sınırı aştı'), action: t('Kasa özetine bak') };
    case 'POS_LONG_OPEN':
      if (num(d.minutes) >= 60 && num(d.minutes) % 60 === 0) return { text: t('{n} adisyon {saat} saatten uzun süredir açık', { n: num(d.count), saat: num(d.minutes) / 60 }), action: t('Açık adisyonlara bak') };
      return { text: t('{n} adisyon {dakika} dakikadan uzun süredir açık', { n: num(d.count), dakika: num(d.minutes) }), action: t('Açık adisyonlara bak') };
    case 'POS_NO_SALE':
      return { text: t('Çekmece satışsız {n} kez açıldı', { n: num(d.count) }), action: t('Kasa geçmişine bak') };
    case 'POS_TREAT_RATE':
      return { text: t('İkram oranı %{oran} oldu', { oran: num(d.ratio).toFixed(1) }), action: t('İkramları incele') };
    case 'SALE_CANCELLED':
      return { text: t('İncelenmemiş iptal fişi: {n}', { n: num(d.count) }), action: t('İptalleri incele') };
    case 'RECIPE_UNIT': {
      const count = num(d.count);
      const name = str(d.recipeName) ?? '';
      return {
        text: count > 1 ? t('{n} reçetede birim yanlış, ilki {recete}; stok yanlış düşüyor', { n: count, recete: name }) : t('{recete} reçetesinde birim yanlış; stok yanlış düşüyor', { recete: name }),
        action: t('Reçeteleri aç'),
      };
    }
    case 'COST_RISE':
      return { text: t('{malzeme} zamlandı: {n} ürünün kârı düştü, ayda yaklaşık {tutar}', { malzeme: str(d.material) ?? t('Malzeme'), n: num(d.count), tutar: fmtMoney(num(d.loss)) }), action: t('Önerilen fiyatlara bak') };
    case 'POS_CASH_DIFF': {
      const cash = num(d.cash);
      const who = str(d.cashier);
      const at = str(d.closedAt);
      const more = num(d.count) - 1;
      const other = num(d.other);
      const what = cash && other && who && at
        ? t('{kisi} kasayı farkla kapattı: nakit {nakit}, diğer ödemeler {diger} ({zaman})', { kisi: who, nakit: signedMoney(cash), diger: signedMoney(other), zaman: whenOf(at, now) })
        : cash && who && at
        ? t(cash < 0 ? tx('{kisi} kasayı {tutar} eksikle kapattı ({zaman})') : tx('{kisi} kasayı {tutar} fazlayla kapattı ({zaman})'), { kisi: who, tutar: fmtMoney(Math.abs(cash)), zaman: whenOf(at, now) })
        : t('Kapanışta ödeme yöntemi veya tutar farkı var');
      return { text: more > 0 ? t('{ilk}, farklı kapanan {n} kasa daha var', { ilk: what, n: more }) : what, action: t('Kasa farkına bak') };
    }
    case 'POS_STALE': {
      const name = str(d.sourceName) ?? t('Bir kasa kaynağı');
      const mins = typeof d.minutesSince === 'number' ? d.minutesSince : null;
      if (d.state === 'ERROR') return { text: t('{name} bağlantısı hata veriyor', { name }), action: t('Kaynağı kontrol et') };
      return {
        text: mins === null ? t('{name} kaynağından hiç veri gelmedi', { name }) : t('{name} kaynağından {sure} veri gelmiyor', { name, sure: fmtDuration(mins) }),
        action: t('Kaynağı kontrol et'),
      };
    }
    case 'HANDOVER_OPEN': {
      const count = num(d.count);
      const v = { is: str(d.first) ?? '', gun: num(d.days), n: count - 1 };
      return {
        text: count > 1 ? t('{gun} gündür bitmeyen devir işi: {is}; {n} iş daha var', v) : t('{gun} gündür bitmeyen devir işi: {is}', v),
        action: t('Devir notlarını aç'),
      };
    }
    default:
      return { text: t('Kontrol edilmesi gereken bir kayıt var'), action: t('Aç') };
  }
}

export const SEVERITY_STATUS: Record<AttentionSeverity, Status> = { critical: 'critical', warning: 'behind', info: 'info' };
export const SEVERITY_LABEL: Record<AttentionSeverity, string> = { critical: tx('Kritik'), warning: tx('Dikkat'), info: tx('Onay bekliyor') };
