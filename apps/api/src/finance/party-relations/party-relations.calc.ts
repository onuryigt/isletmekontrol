import { t, type Lang } from '../../i18n/dictionary';
import { tmsg } from '../../i18n/msg';
/**
 * Cari ilişkileri: taksitli ödeme planı, ödeme sözü, mutabakat mektubu ve
 * fatura itirazının veritabanından bağımsız hesapları. Tutarlar kuruştur,
 * tarihler YYYY-AA-GG biçimindedir.
 */

export type PlanInterval = 'WEEK' | 'MONTH';
export type InstallmentState = 'PAID' | 'PENDING' | 'OVERDUE';
export type PromiseState = 'PENDING' | 'KEPT' | 'PARTIAL' | 'BROKEN' | 'CANCELLED';
export type LetterResponse = 'PENDING' | 'AGREED' | 'DISAGREED' | 'NO_RESPONSE';
export type DisputeStatus = 'OPEN' | 'ACCEPTED' | 'REJECTED';
export type DisputeRaisedBy = 'US' | 'PARTY';

export const PLAN_INTERVAL_LABEL: Record<PlanInterval, string> = { WEEK: 'Haftalık', MONTH: 'Aylık' };
export const INSTALLMENT_STATE_LABEL: Record<InstallmentState, string> = { PAID: 'Ödendi', PENDING: 'Bekliyor', OVERDUE: 'Gecikti' };
export const PROMISE_STATE_LABEL: Record<PromiseState, string> = {
  PENDING: 'Bekliyor',
  KEPT: 'Tutuldu',
  PARTIAL: 'Kısmen tutuldu',
  BROKEN: 'Tutulmadı',
  CANCELLED: 'İptal edildi',
};
export const LETTER_RESPONSE_LABEL: Record<LetterResponse, string> = {
  PENDING: 'Cevap bekleniyor',
  AGREED: 'Mutabık',
  DISAGREED: 'Mutabık değil',
  NO_RESPONSE: 'Cevapsız',
};
export const DISPUTE_STATUS_LABEL: Record<DisputeStatus, string> = {
  OPEN: 'Açık',
  ACCEPTED: 'Çözüldü (kabul edildi)',
  REJECTED: 'Reddedildi',
};
export type DisputeSettlement = 'RETURN' | 'PRICE_DIFFERENCE' | 'NONE';
export const DISPUTE_SETTLEMENT_LABEL: Record<DisputeSettlement, string> = { RETURN: 'İade faturası', PRICE_DIFFERENCE: 'Fark faturası', NONE: 'Belge açılmadı' };

/** Hazır itiraz sebepleri. `needsNote`: açıklama ister. `needsFile`: merkez, dosya eklenmeden kabul edemez. */
export const DISPUTE_REASONS = [
  { code: 'MISSING_QUANTITY', label: 'Eksik geldi', needsNote: false, needsFile: false },
  { code: 'NOT_RECEIVED', label: 'Mal ya da hizmet alınmadı', needsNote: false, needsFile: false },
  { code: 'NOT_ORDERED', label: 'Sipariş verilmemişti', needsNote: false, needsFile: false },
  { code: 'WRONG_PRODUCT', label: 'Yanlış ürün geldi', needsNote: false, needsFile: true },
  { code: 'DAMAGED', label: 'Hasarlı geldi', needsNote: false, needsFile: true },
  { code: 'EXPIRED', label: 'Tarihi geçmiş ya da yakın', needsNote: false, needsFile: true },
  { code: 'QUALITY', label: 'Kalitesi uygun değil', needsNote: false, needsFile: true },
  { code: 'PRICE_DIFFERENT', label: 'Fiyat anlaşılandan farklı', needsNote: true, needsFile: false },
  { code: 'DISCOUNT_MISSING', label: 'İndirim uygulanmamış', needsNote: true, needsFile: false },
  { code: 'VAT_WRONG', label: 'KDV oranı yanlış', needsNote: true, needsFile: false },
  { code: 'DUPLICATE', label: 'Aynı iş iki kez faturalanmış', needsNote: false, needsFile: false },
  { code: 'WRONG_BRANCH', label: 'Başka şubenin faturası', needsNote: false, needsFile: false },
  { code: 'ALREADY_RETURNED', label: 'Mal geri gönderilmişti', needsNote: true, needsFile: false },
  { code: 'OTHER', label: 'Diğer', needsNote: true, needsFile: false },
] as const;
export type DisputeReasonCode = (typeof DISPUTE_REASONS)[number]['code'];
export const disputeReason = (code: string | null) => DISPUTE_REASONS.find((r) => r.code === code) ?? null;

/** İtiraz edilen kalem. `quantity` boşsa yalnız tutara itiraz edilir. Tutar KDV dahildir. */
export interface DisputeLine {
  lineId: string;
  productName: string;
  unit: string;
  quantity: number | null;
  amount: number;
}

export const DISPUTE_RAISED_BY_LABEL: Record<DisputeRaisedBy, string> = { US: 'Biz', PARTY: 'Karşı taraf' };

/** Bir planda en çok taksit. */
export const MAX_INSTALLMENTS = 120;
/** Tek belge sınırıyla aynı: 20 milyon TL. */
export const MAX_AMOUNT = 2_000_000_000;

const DAY_MS = 86_400_000;
const isDay = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));

export function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Ay ekler; ayın günü korunur, hedef ay kısaysa ayın son gününe çekilir
 * (31 Ocak + 1 ay = 28/29 Şubat, + 2 ay = 31 Mart).
 */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  const ty = Math.floor(total / 12);
  const tm = total % 12;
  const last = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  return `${String(ty).padStart(4, '0')}-${String(tm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

export interface InstallmentInput {
  dueDate: string;
  amount: number;
}

/**
 * Toplamı N eşit taksite böler. Kuruş artığı son taksite eklenir; böylece
 * taksitlerin toplamı her zaman toplam tutara eşittir.
 */
export function splitInstallments(total: number, count: number, firstDue: string, interval: PlanInterval, step = 1): InstallmentInput[] {
  if (!Number.isInteger(total) || total <= 0) throw new Error(tmsg('Toplam tutar sıfırdan büyük olmalı.'));
  if (!Number.isInteger(count) || count < 1 || count > MAX_INSTALLMENTS) throw new Error(tmsg('Taksit sayısı 1 ile {max} arasında olmalı.', { max: MAX_INSTALLMENTS }));
  if (count > total) throw new Error(tmsg('Taksit sayısı toplam kuruştan fazla olamaz.'));
  const base = Math.floor(total / count);
  return Array.from({ length: count }, (_, i) => ({
    dueDate: interval === 'WEEK' ? addDays(firstDue, 7 * step * i) : addMonths(firstDue, step * i),
    amount: i === count - 1 ? total - base * (count - 1) : base,
  }));
}

/** Elle düzeltilmiş taksit listesinin denetimi; sorun yoksa null. */
export function installmentsError(list: InstallmentInput[], total: number): string | null {
  if (list.length === 0) return tmsg('En az bir taksit gerekir.');
  if (list.length > MAX_INSTALLMENTS) return tmsg('En çok {max} taksit olabilir.', { max: MAX_INSTALLMENTS });
  for (const [i, it] of list.entries()) {
    if (!isDay(it.dueDate)) return tmsg('{n}. taksitin vadesi geçersiz.', { n: i + 1 });
    if (!Number.isInteger(it.amount) || it.amount <= 0) return tmsg('{n}. taksitin tutarı sıfırdan büyük olmalı.', { n: i + 1 });
    if (i > 0 && it.dueDate < list[i - 1].dueDate) return tmsg('{n}. taksitin vadesi bir öncekinden önce olamaz.', { n: i + 1 });
  }
  const sum = list.reduce((a, it) => a + it.amount, 0);
  if (sum !== total) return tmsg('Taksitlerin toplamı ({sum} TL) plan tutarına ({total} TL) eşit olmalı.', { sum: (sum / 100).toFixed(2), total: (total / 100).toFixed(2) });
  return null;
}

export interface MoneyMove {
  date: string;
  /** Carinin hesabından kapanan tutar (kuruş, artı). */
  amount: number;
}

export interface InstallmentView extends InstallmentInput {
  seq: number;
  paid: number;
  remaining: number;
  state: InstallmentState;
}

/**
 * Taksit durumları: plandaki saymaya başlama gününden sonraki onaylı ödeme
 * ya da tahsilatlar tarih sırasıyla taksitlere sırayla dağıtılır. Elle bağ
 * gerekmez. Tamamı kapanan taksit ödendi; vadesi bugünden önce olup kapanmayan
 * gecikti; gerisi bekliyor (kısmen ödenmişse ödenen tutar ayrıca görünür).
 */
export function installmentStates(list: InstallmentInput[], moves: MoneyMove[], countFrom: string, today: string) {
  let pool = moves.filter((m) => m.date >= countFrom && m.amount > 0).reduce((a, m) => a + m.amount, 0);
  const items: InstallmentView[] = list.map((it, i) => {
    const paid = Math.min(pool, it.amount);
    pool -= paid;
    const remaining = it.amount - paid;
    const state: InstallmentState = remaining === 0 ? 'PAID' : it.dueDate < today ? 'OVERDUE' : 'PENDING';
    return { seq: i + 1, dueDate: it.dueDate, amount: it.amount, paid, remaining, state };
  });
  const total = list.reduce((a, it) => a + it.amount, 0);
  const paidTotal = items.reduce((a, it) => a + it.paid, 0);
  const next = items.find((it) => it.state !== 'PAID') ?? null;
  return {
    items,
    total,
    paidTotal,
    remaining: total - paidTotal,
    overdueAmount: items.filter((it) => it.state === 'OVERDUE').reduce((a, it) => a + it.remaining, 0),
    overdueCount: items.filter((it) => it.state === 'OVERDUE').length,
    /** Plan tutarını aşan ödeme (plan dışı ödeme ya da fazla ödeme). */
    surplus: pool,
    next: next ? { seq: next.seq, dueDate: next.dueDate, remaining: next.remaining } : null,
    completed: paidTotal === total,
  };
}

export interface PromiseInput {
  id: string;
  /** Sözün alındığı gün: bu günden önceki ödemeler söze sayılmaz. */
  givenOn: string;
  /** Ödeme sözü verilen gün. */
  promiseDate: string;
  amount: number;
  cancelled: boolean;
}

export interface PromiseView {
  collected: number;
  state: PromiseState;
  overdue: boolean;
}

/**
 * Ödeme sözlerinin durumu. Her ödeme, tarih sırasıyla, sözün alındığı gün ile
 * söz günü arasına düşen ve henüz dolmamış en erken söze yazılır; bir ödeme
 * iki söze birden sayılmaz. Tutar dolarsa tutuldu; söz günü geçmiş ve hiç
 * ödeme yoksa tutulmadı, eksikse kısmen; söz günü gelmemişse bekliyor.
 */
export function promiseStates(promises: PromiseInput[], moves: MoneyMove[], today: string): Map<string, PromiseView> {
  const active = promises.filter((p) => !p.cancelled).sort((a, b) => (a.promiseDate === b.promiseDate ? a.givenOn.localeCompare(b.givenOn) : a.promiseDate.localeCompare(b.promiseDate)));
  const collected = new Map<string, number>(active.map((p) => [p.id, 0]));
  for (const m of [...moves].sort((a, b) => a.date.localeCompare(b.date))) {
    let left = m.amount;
    for (const p of active) {
      if (left <= 0) break;
      if (m.date < p.givenOn || m.date > p.promiseDate) continue;
      const room = p.amount - (collected.get(p.id) ?? 0);
      if (room <= 0) continue;
      const take = Math.min(room, left);
      collected.set(p.id, (collected.get(p.id) ?? 0) + take);
      left -= take;
    }
  }
  const out = new Map<string, PromiseView>();
  for (const p of promises) {
    if (p.cancelled) {
      out.set(p.id, { collected: 0, state: 'CANCELLED', overdue: false });
      continue;
    }
    const got = collected.get(p.id) ?? 0;
    const passed = p.promiseDate < today;
    const state: PromiseState = got >= p.amount ? 'KEPT' : !passed ? 'PENDING' : got === 0 ? 'BROKEN' : 'PARTIAL';
    out.set(p.id, { collected: got, state, overdue: passed && got < p.amount });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Mutabakat
// ---------------------------------------------------------------------------

/**
 * Mutabakat bakiyesi, carinin bizim defterimizdeki net durumudur:
 * alacağımız − borcumuz. Artı: cari bize borçlu (borç bakiyesi); eksi: biz
 * cariye borçluyuz (alacak bakiyesi).
 */
export type BalanceDirection = 'DEBIT' | 'CREDIT' | 'ZERO';
export const directionOf = (net: number): BalanceDirection => (net > 0 ? 'DEBIT' : net < 0 ? 'CREDIT' : 'ZERO');
export const DIRECTION_LABEL: Record<BalanceDirection, string> = { DEBIT: 'Borç', CREDIT: 'Alacak', ZERO: 'Bakiye yok' };

const money = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const tlText = (kurus: number) => `${money.format(Math.abs(kurus) / 100)} TL`;
export const trDate = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}.${day.slice(0, 4)}`;

/** Bakiyenin cümle hâli (karşı tarafın bakış açısıyla, mutabakat dilinde). */
export function balanceSentence(net: number, lang: Lang = 'tr'): string {
  if (net === 0) return t(lang, 'hesabınız bakiye vermemektedir (sıfır).');
  return net > 0
    ? t(lang, 'hesabınız {amount} BORÇ bakiyesi vermektedir.', { amount: tlText(net) })
    : t(lang, 'hesabınız {amount} ALACAK bakiyesi vermektedir.', { amount: tlText(net) });
}

export interface LetterText {
  businessName: string;
  partyName: string;
  cutoff: string;
  net: number;
  reference: string;
}

/** E-posta konusu ve gövdesi. Gönderim yapılmaz; kullanıcı kopyalar ya da e-posta programında açar. */
export function letterEmail(p: LetterText, lang: Lang = 'tr'): { subject: string; body: string } {
  const subject = t(lang, 'Cari hesap mutabakatı – {date} – {business}', { date: trDate(p.cutoff), business: p.businessName });
  const body = [
    t(lang, 'Sayın {name} yetkilisi,', { name: p.partyName }),
    '',
    t(lang, 'Kayıtlarımıza göre {date} tarihi itibarıyla {balance}', { date: trDate(p.cutoff), balance: balanceSentence(p.net, lang) }),
    '',
    t(
      lang,
      'Kayıtlarınızla karşılaştırıp, bakiye sizin kayıtlarınızla uyuşuyorsa "Mutabıkız", uyuşmuyorsa "Mutabık değiliz" diyerek kendi kayıtlarınızdaki bakiyeyi ve varsa farkın nedenini bu e-postayı yanıtlayarak bildirmenizi rica ederiz. Ekteki mutabakat mektubunu imzalayıp kaşeleyerek de gönderebilirsiniz.',
    ),
    '',
    t(lang, 'Başvuru no: {no}', { no: p.reference }),
    '',
    t(lang, 'Saygılarımızla,'),
    p.businessName,
  ].join('\n');
  return { subject, body };
}

/** E-posta programında hazır mesaj açan bağlantı (gönderimi kullanıcı yapar). */
export function mailtoLink(to: string | null, mail: { subject: string; body: string }): string {
  const q = `subject=${encodeURIComponent(mail.subject)}&body=${encodeURIComponent(mail.body)}`;
  return `mailto:${to ? encodeURIComponent(to).replace(/%40/g, '@') : ''}?${q}`;
}

/** Mektubun kısa başvuru numarası: tur tarihi ve mektup kimliğinin başı. */
export const letterReference = (cutoff: string, letterId: string) => `MT-${cutoff.replace(/-/g, '')}-${letterId.slice(0, 6).toUpperCase()}`;

export interface LetterForSummary {
  response: LetterResponse;
  balance: number;
  reportedBalance: number | null;
  sentAt: Date | string | null;
}

/** Karşı tarafın bildirdiği bakiye ile bizim bakiyemiz arasındaki fark (bizimki − onlarınki); bildirilmediyse null. */
export const letterDifference = (l: { response: LetterResponse; balance: number; reportedBalance: number | null }) =>
  l.response === 'DISAGREED' && l.reportedBalance !== null ? l.balance - l.reportedBalance : null;

export function roundSummary(letters: LetterForSummary[]) {
  const by = (r: LetterResponse) => letters.filter((l) => l.response === r).length;
  const diffs = letters.map(letterDifference).filter((d): d is number => d !== null);
  return {
    letters: letters.length,
    sent: letters.filter((l) => l.sentAt).length,
    pending: by('PENDING'),
    agreed: by('AGREED'),
    disagreed: by('DISAGREED'),
    noResponse: by('NO_RESPONSE'),
    answered: by('AGREED') + by('DISAGREED'),
    /** Farkların mutlak toplamı (kuruş). */
    differenceTotal: diffs.reduce((a, d) => a + Math.abs(d), 0),
    differenceCount: diffs.filter((d) => d !== 0).length,
    /** Bizim kayıtlarımızdaki toplam net bakiye. */
    balanceTotal: letters.reduce((a, l) => a + l.balance, 0),
  };
}

/** İtiraz edilen tutar, fatura toplamını aşamaz ve sıfırdan büyük olmalı. */
export function disputeAmountError(amount: number, invoiceTotal: number): string | null {
  if (!Number.isInteger(amount) || amount <= 0) return tmsg('İtiraz edilen tutar sıfırdan büyük olmalı.');
  if (amount > invoiceTotal) return tmsg('İtiraz edilen tutar fatura toplamını aşamaz.');
  return null;
}
