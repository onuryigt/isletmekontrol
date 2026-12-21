/**
 * u-pano: POS onay talebinde bekleme süresi ve "uzun bekliyor" işareti.
 *
 * Süre sunucu saatiyle hesaplanır (cihaz saati kaymış olsa da aynı sayı).
 * Uzun bekleme eşiği talebin kendi karar aralığının (talep anı ile SMS yedeği
 * arasındaki süre) yarısıdır, en az bir dakika: politika sonradan değişse de
 * her talep kendi süresiyle ölçülür. Panel listesinde bekleyen talepler en
 * uzun bekleyenden başlar, kararı verilmişler sonra ve en yeniden eskiye.
 */
export interface WaitRow {
  decision: string;
  createdAt: Date;
  smsAt: Date;
  expiresAt: Date;
}

export const MIN_LONG_WAIT_SECONDS = 60;

export function waitInfo(r: WaitRow, now: Date): { waitedSeconds: number | null; longWait: boolean } {
  if (r.decision !== 'PENDING' || r.expiresAt <= now) return { waitedSeconds: null, longWait: false };
  const waited = Math.max(0, Math.floor((now.getTime() - r.createdAt.getTime()) / 1000));
  const window = Math.max(0, Math.floor((r.smsAt.getTime() - r.createdAt.getTime()) / 1000));
  return { waitedSeconds: waited, longWait: waited >= Math.max(MIN_LONG_WAIT_SECONDS, Math.floor(window / 2)) };
}

/** Bekleyen (süresi dolmamış) talepler önce, en uzun bekleyen başta; sonra kalanlar en yeniden. */
export function panelOrder<T extends WaitRow>(rows: T[], now: Date): T[] {
  const open = (r: T) => r.decision === 'PENDING' && r.expiresAt > now;
  return [...rows].sort((a, b) => {
    const oa = open(a);
    const ob = open(b);
    if (oa !== ob) return oa ? -1 : 1;
    return oa ? a.createdAt.getTime() - b.createdAt.getTime() : b.createdAt.getTime() - a.createdAt.getTime();
  });
}
