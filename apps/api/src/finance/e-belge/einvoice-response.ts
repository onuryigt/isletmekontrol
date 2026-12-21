import { tmsg } from '../../i18n/msg';
/**
 * Gelen ticari e-faturaya kabul / ret yanıtının kuralları (ikinci tur,
 * cari2 madde 14). Saf işlevler: veritabanına ve entegratöre dokunmaz;
 * servis ve birim testleri aynı kuralı kullanır.
 *
 * - Kabul / ret yalnız ticari faturada (TICARIFATURA) verilir. Temel
 *   fatura alıcıya ulaşınca kabul edilmiş sayılır; sistemde yanıtı yoktur.
 * - Yanıt süresi faturanın alınmasından itibaren 8 gündür. Süre geçen
 *   ticari fatura kabul edilmiş sayılır; itiraz sistem dışından yapılır.
 * - GİB'e ulaşan yanıt geri alınamaz. Yalnız yerel kayıt (entegratör yok)
 *   ya da entegratör kuyruğunda bekleyen yanıt geri alınır.
 */

export type ResponseStatus = 'NONE' | 'ACCEPTED' | 'REJECTED';
export type ResponseDecision = 'ACCEPT' | 'REJECT';

export const RESPONSE_WINDOW_DAYS = 8;
const DAY_MS = 86_400_000;

export const RESPONSE_LABEL: Record<ResponseStatus, string> = { NONE: 'Yanıt yok', ACCEPTED: 'Kabul edildi', REJECTED: 'Reddedildi' };
export const DECISION_STATUS: Record<ResponseDecision, Exclude<ResponseStatus, 'NONE'>> = { ACCEPT: 'ACCEPTED', REJECT: 'REJECTED' };

const profileKey = (p: string | null | undefined) => (p ?? '').trim().toUpperCase();

/** Bu senaryoda kabul / ret yanıtı verilir mi? */
export const isCommercial = (profile: string | null | undefined) => profileKey(profile) === 'TICARIFATURA';

/** Yanıtın son anı: alıştan itibaren 8 gün. Ticari değilse null. */
export function responseDeadline(profile: string | null | undefined, receivedAt: Date): Date | null {
  return isCommercial(profile) ? new Date(receivedAt.getTime() + RESPONSE_WINDOW_DAYS * DAY_MS) : null;
}

const trDate = (d: Date) => new Intl.DateTimeFormat('tr-TR', { timeZone: 'Europe/Istanbul', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(d);

/** Senaryo neden yanıt almıyor (ticari ise null). */
export function profileBlock(profile: string | null | undefined): string | null {
  const p = profileKey(profile);
  if (p === 'TICARIFATURA') return null;
  if (p === 'TEMELFATURA') {
    return tmsg('Temel faturada kabul ya da ret yanıtı yoktur: fatura alıcıya ulaşınca kabul edilmiş sayılır. İtirazınızı gönderene sistem dışından (ör. noter ya da KEP) bildirebilirsiniz.');
  }
  if (!p) return tmsg('Faturanın senaryosu (profil) belgede yazmıyor. Kabul ya da ret yalnız ticari faturada (TICARIFATURA) verilir.');
  return tmsg('{profile} senaryosunda kabul ya da ret yanıtı verilmez; yalnız ticari faturada (TICARIFATURA) verilir.', { profile: p });
}

export interface ResponseState {
  profile: string | null;
  receivedAt: Date;
  status: 'NEW' | 'CONVERTED' | 'IGNORED';
  /** Aktarılan taslak faturanın durumu (varsa). */
  invoiceStatus: string | null;
  responseStatus: ResponseStatus;
  responseSent: boolean;
}

/**
 * Yeni yanıt (ya da iletilemeyen yanıtın yeniden iletimi) neden verilemez?
 * Verilebiliyorsa null. `decision` verilmezse genel durum sorulur.
 */
export function respondBlock(s: ResponseState, now: Date, decision?: ResponseDecision): string | null {
  const p = profileBlock(s.profile);
  if (p) return p;
  if (s.responseStatus !== 'NONE') {
    const accepted = s.responseStatus === 'ACCEPTED';
    if (s.responseSent) return accepted ? tmsg('Bu e-Faturaya kabul yanıtı verildi ve entegratöre iletildi; değiştirilemez.') : tmsg('Bu e-Faturaya ret yanıtı verildi ve entegratöre iletildi; değiştirilemez.');
    if (!decision || DECISION_STATUS[decision] !== s.responseStatus) return accepted ? tmsg('Bu e-Faturaya kabul yanıtı kaydedildi. Değiştirmek için önce yanıtı geri alın.') : tmsg('Bu e-Faturaya ret yanıtı kaydedildi. Değiştirmek için önce yanıtı geri alın.');
  }
  const deadline = responseDeadline(s.profile, s.receivedAt) as Date;
  if (now.getTime() > deadline.getTime()) {
    return tmsg('Yanıt süresi {date} tarihinde doldu (alıştan itibaren {days} gün). Süresi geçen ticari fatura kabul edilmiş sayılır; itirazı sistem dışından (ör. noter ya da KEP) yapabilirsiniz.', { date: trDate(deadline), days: RESPONSE_WINDOW_DAYS });
  }
  if (decision === 'REJECT' && s.status === 'CONVERTED' && s.invoiceStatus !== 'CANCELLED' && s.invoiceStatus !== 'REJECTED') {
    return tmsg('Bu e-Fatura alış faturasına aktarıldı. Reddetmeden önce aktarılan faturayı iptal edin ya da reddedin; yoksa reddettiğiniz fatura cari bakiyede kalır.');
  }
  return null;
}

/**
 * Yanıt geri alınabilir mi? `canWithdraw`: yanıt entegratöre iletildiyse
 * entegratör geri çekmeyi destekliyor mu (kuyruktaki yanıt için).
 */
export function revertBlock(s: Pick<ResponseState, 'responseStatus' | 'responseSent'>, canWithdraw: boolean): string | null {
  if (s.responseStatus === 'NONE') return 'Bu e-Faturaya verilmiş bir yanıt yok.';
  if (s.responseSent && !canWithdraw) {
    return "Yanıt entegratör üzerinden GİB'e iletildi. GİB'e ulaşan kabul ya da ret geri alınamaz; düzeltme için gönderenle iade ya da yeni fatura üzerinden anlaşın.";
  }
  return null;
}

/** Kalan süre (ms). Ticari değilse ya da yanıt verildiyse null. */
export function remainingMs(profile: string | null, receivedAt: Date, responseStatus: ResponseStatus, now: Date): number | null {
  const d = responseDeadline(profile, receivedAt);
  if (!d || responseStatus !== 'NONE') return null;
  return d.getTime() - now.getTime();
}
