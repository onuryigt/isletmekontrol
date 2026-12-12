/**
 * Çıkışı unutulmuş giriş kayıtları (cila 4). Açık bir kayıt bu kadar saati
 * geçince "çıkış yapılmamış" sayılır: puantaja, bordroya, personel
 * maliyetine ve prime süre olarak girmez, yönetici düzeltene kadar işaretli
 * kalır. Aksi hâlde cuma çıkışı unutulan bir kayıt pazartesi 72 saat fazla
 * mesai gibi görünürdü. 14 saat, İş Kanunu'nun günlük 11 saat çalışma
 * sınırının ve mola payının üstündedir; gerçek bir vardiya buna ulaşmaz.
 */
export const MISSING_CLOCK_OUT_HOURS = 14;
const LIMIT_MS = MISSING_CLOCK_OUT_HOURS * 3_600_000;

type Rec = { clockInAt: Date; clockOutAt: Date | null; clockOutMissing?: boolean };

/** Açık ve 14 saati geçmiş kayıt (henüz kapatılmamış). */
export function isForgottenOpen(r: Rec, now: Date): boolean {
  return r.clockOutAt === null && now.getTime() - r.clockInAt.getTime() >= LIMIT_MS;
}

/** Çıkışı eksik kayıt: ya açık ve 14 saati geçmiş ya da sistem bu yüzden kapatmış. */
export function isMissingClockOutRecord(r: Rec, now: Date): boolean {
  return r.clockOutMissing === true || isForgottenOpen(r, now);
}

/**
 * Süre hesabında kaydın bitişi: kapalıysa çıkış anı, açık ve 14 saatten
 * kısaysa şimdi, çıkışı unutulmuşsa giriş anı (sıfır süre).
 */
export function countedEnd(r: Rec, now: Date): Date {
  if (r.clockOutMissing) return r.clockInAt;
  if (r.clockOutAt) return r.clockOutAt;
  return isForgottenOpen(r, now) ? r.clockInAt : now;
}
