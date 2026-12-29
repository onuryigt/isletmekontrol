/**
 * Muhasebe denetimleri (u-muhasebe): eşikler, fiyat sapması, KDV beyanname
 * kilidi, itiraz e-postası. Sunucu: `apps/api/src/finance/controls/`.
 */
import { useAccountQuery } from './queries';
import { t } from '../i18n';

export interface ControlSettings {
  priceDeviationPct: number;
  costJumpPct: number;
  vatCadence: 'MONTHLY' | 'QUARTERLY';
  dueReminderDays: number;
  /** k4-muhasebe B13: borçlu cariye e-posta (varsayılan kapalı). */
  dueReminderEmail?: boolean;
  /** k4-muhasebe B13: borçlu cariye SMS (varsayılan kapalı). */
  dueReminderSms?: boolean;
  updatedByName: string | null;
  updatedAt: string | null;
  canManage: boolean;
}

export interface PriceDeviation {
  lineId: string;
  productName: string;
  unitNet: number;
  previousUnitNet: number;
  previousDate: string;
  previousDocumentNo: string;
  previousPartyName: string | null;
  changePct: number;
  basis: 'STOCK' | 'NAME';
}

export interface VatLock {
  id: string;
  cadence: 'MONTHLY' | 'QUARTERLY';
  label: string;
  periodStart: string;
  periodEnd: string;
  outputVat: number;
  inputVat: number;
  payable: number;
  note: string | null;
  lockedByName: string;
  lockedAt: string;
  unlockedAt: string | null;
  unlockedByName: string | null;
  unlockReason: string | null;
}

export interface VatLockPreview {
  start: string;
  end: string;
  label: string;
  cadence: 'MONTHLY' | 'QUARTERLY';
  pendingInvoices: number;
  locked: boolean;
  totals: { output: number; input: number; withheldSales?: number; withheldPurchases?: number; invoiceCount: number; byRate: { side: 'OUT' | 'IN'; rate: number; base: number; vat: number }[] };
  closes: { month: string; label: string; closed: boolean }[];
}

export const CONTROLS_INVALIDATE = ['finance-controls', 'vat-locks', 'ledger-invoice', 'stock-costs', 'due-reminder-sends'];

/** k4-muhasebe B13: borçluya giden vade hatırlatması kaydı. */
export interface DueReminderSend {
  id: string;
  partyId: string;
  partyName: string | null;
  kind: 'INSTALLMENT' | 'PROMISE';
  dueDate: string;
  channel: 'EMAIL' | 'SMS';
  recipient: string;
  amount: number;
  status: 'PENDING' | 'SENT' | 'FAILED';
  error: string | null;
  /** k5-finans: kaç kez denendi; kendiliğinden en çok `maxAttempts`. */
  attempts: number;
  maxAttempts: number;
  lastAttemptAt: string;
  nextRetryAt: string | null;
  /** Yetkili kişi elle yeniden deneyebilir mi. */
  canRetry: boolean;
  createdAt: string;
  sentAt: string | null;
}

export const useDueReminderSends = (businessId: string | undefined, partyId?: string) =>
  useAccountQuery<{ canManage?: boolean; items: DueReminderSend[] }>('due-reminder-sends', `/finance/due-reminder-sends?businessId=${businessId}${partyId ? `&partyId=${partyId}` : ''}`, !!businessId, [businessId, partyId]);

export const useControlSettings = (businessId: string | undefined) =>
  useAccountQuery<ControlSettings>('finance-controls', `/finance/control-settings?businessId=${businessId}`, !!businessId, [businessId]);

export const usePriceDeviations = (invoiceId: string | null, enabled = true) =>
  useAccountQuery<{ threshold: number; items: PriceDeviation[] }>('price-deviations', `/finance/invoices/${invoiceId}/price-deviations`, !!invoiceId && enabled, [invoiceId]);

export const useVatLocks = (businessId: string | undefined, period: string) =>
  useAccountQuery<{ cadence: 'MONTHLY' | 'QUARTERLY'; canManage: boolean; locks: VatLock[]; preview: VatLockPreview | null }>(
    'vat-locks',
    `/finance/vat-locks?businessId=${businessId}${period ? `&period=${period}` : ''}`,
    !!businessId,
    [businessId, period],
  );

/** Beyanname dönemi seçenekleri: son 12 ay (aylık) ya da son 4 çeyrek. */
export function vatPeriodOptions(cadence: 'MONTHLY' | 'QUARTERLY', today = new Date()): { value: string; label: string }[] {
  const names = [t('Ocak'), t('Şubat'), t('Mart'), t('Nisan'), t('Mayıs'), t('Haziran'), t('Temmuz'), t('Ağustos'), t('Eylül'), t('Ekim'), t('Kasım'), t('Aralık')];
  const out: { value: string; label: string }[] = [];
  let y = today.getFullYear();
  let m = today.getMonth() + 1;
  if (cadence === 'QUARTERLY') m = m - ((m - 1) % 3);
  const step = cadence === 'QUARTERLY' ? 3 : 1;
  for (let i = 0; i < (cadence === 'QUARTERLY' ? 4 : 12); i += 1) {
    m -= step;
    if (m < 1) {
      m += 12;
      y -= 1;
    }
    const value = `${y}-${String(m).padStart(2, '0')}`;
    out.push({ value, label: cadence === 'QUARTERLY' ? t('{y} {deger}. çeyrek', { y, deger: (m + 2) / 3 }) : `${names[m - 1]} ${y}` });
  }
  return out;
}
