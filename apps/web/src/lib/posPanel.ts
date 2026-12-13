/**
 * Satış ekranı (POS-1) panel ayarları: adresler, sorgular ve ekranların
 * ortak kuralları. Yanıt tipleri `lib/pos.ts`'te; tutarlar kuruş, KDV dahil.
 */
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';

import { financeQs } from './finance';
import type { PermissionKey } from './permissions';
import type { MenuAdmin, MenuLinkOptions, MyPinStatus, PosPaymentMethodsResponse, PosStaffRow, PosTerminal } from './pos';
import { useSession } from './session';

export const POS_PATHS = {
  catalog: '/panel/satis-ekrani/katalog',
  paymentMethods: '/panel/satis-ekrani/odeme-yontemleri',
  terminals: '/panel/satis-ekrani/terminaller',
  myPin: '/panel/satis-ekrani/pinim',
  /** Tam ekran satış ekranı (panel kabuğunun dışında). */
  screen: '/satis',
} as const;

export const POS_ANY: readonly PermissionKey[] = ['POS_MANAGE', 'POS_SELL'];

/** Bu tarayıcı terminal yapılınca cihaz anahtarının saklandığı yer (/satis okur). */
export const POS_TERMINAL_STORAGE_KEY = 'ik.pos.terminal';

/** Cihaz anahtarını saklar; tarayıcı izin vermezse `false`. */
export function saveTerminalToken(token: string): boolean {
  try {
    localStorage.setItem(POS_TERMINAL_STORAGE_KEY, token);
    return true;
  } catch {
    return false;
  }
}

export const POS_MENU_INVALIDATE = ['pos-menu', 'pos-link-options'];
export const POS_METHODS_INVALIDATE = ['pos-payment-methods'];
export const POS_TERMINALS_INVALIDATE = ['pos-terminals'];
export const POS_STAFF_INVALIDATE = ['pos-staff'];

/** Satış kataloğunda seçilebilen KDV oranları (on binde). */
export const TAX_CHOICES = [0, 100, 1000, 2000] as const;

/**
 * PIN kuralı (sunucudaki pos/pin.ts ile aynı): 4-6 rakam, aynı rakamın
 * tekrarı ve ardışık rakamlar (1234, 9876, 7890) olmaz. Uygunsa `null`.
 */
export function pinProblem(pin: string): string | null {
  if (!/^\d{4,6}$/.test(pin)) return 'PIN 4 ile 6 arasında rakamdan oluşmalı.';
  if (/^(\d)\1+$/.test(pin)) return 'PIN aynı rakamın tekrarı olamaz.';
  const digits = [...pin].map(Number);
  const asc = digits.every((d, i) => i === 0 || d === (digits[i - 1] + 1) % 10);
  const desc = digits.every((d, i) => i === 0 || d === (digits[i - 1] + 9) % 10);
  if (asc || desc) return 'PIN ardışık rakamlardan oluşamaz (ör. 1234).';
  return null;
}

/** Kalan süre "14:05" biçiminde; süre dolmuşsa "0:00". */
export function countdownText(expiresAt: string, now: number): string {
  const s = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now) / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** Fiyat KDV dahil; net fiyat KDV hariç (kuruş, yuvarlanmış). */
export const netPrice = (price: number, taxRateBp: number) => Math.round((price * 10_000) / (10_000 + taxRateBp));

/** "%10" giriş metninden on binde oran; geçersizse null. */
export function taxBpOf(text: string): number | null {
  const t = text.trim().replace('%', '').replace(',', '.');
  if (!/^\d+(\.\d{1,2})?$/.test(t)) return null;
  const v = Math.round(Number(t) * 100);
  return v >= 0 && v <= 10_000 ? v : null;
}

/** Marj rozetinin durumu: %20 altı dikkat, sıfır ve altı kritik. */
export function marginStatus(bp: number | null): 'ahead' | 'behind' | 'critical' | 'info' {
  if (bp === null) return 'info';
  if (bp <= 0) return 'critical';
  if (bp < 2000) return 'behind';
  return 'ahead';
}

// ---- Sorgular ----

function usePosQuery<T>(name: string, path: string, enabled = true) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: [name, accountId, path],
    queryFn: () => api.get<T>(path),
    enabled: !!accountId && enabled,
  });
}

export interface PosUnitBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
}

/** Kişinin satış ekranını yönettiği şubeler ve işletmeleri. */
export function usePosUnits() {
  const q = usePosQuery<PosUnitBranch[]>('pos-units', '/me/branches?permission=POS_MANAGE');
  const businesses = useMemo(() => {
    const seen = new Map<string, { id: string; name: string }>();
    for (const b of q.data ?? []) if (!seen.has(b.businessId)) seen.set(b.businessId, { id: b.businessId, name: b.businessName });
    return [...seen.values()];
  }, [q.data]);
  return { query: q, branches: q.data ?? [], businesses };
}

export const usePosMenu = (businessId: string | undefined) => usePosQuery<MenuAdmin>('pos-menu', `/pos/menu${financeQs({ businessId })}`, !!businessId);
export const usePosLinkOptions = (businessId: string | undefined, enabled = true) =>
  usePosQuery<MenuLinkOptions>('pos-link-options', `/pos/menu/link-options${financeQs({ businessId })}`, enabled && !!businessId);
export const usePosPaymentMethods = (businessId: string | undefined) =>
  usePosQuery<PosPaymentMethodsResponse>('pos-payment-methods', `/pos/payment-methods${financeQs({ businessId })}`, !!businessId);
export const usePosTerminals = (branchId: string | undefined) => usePosQuery<PosTerminal[]>('pos-terminals', `/pos/terminals${financeQs({ branchId })}`);
export const usePosStaff = (branchId: string | undefined) => usePosQuery<PosStaffRow[]>('pos-staff', `/pos/staff${financeQs({ branchId })}`, !!branchId);
export const useMyPin = () => usePosQuery<MyPinStatus>('pos-my-pin', '/pos/me/pin');
