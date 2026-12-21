import type { PosSettingsValues, SettingKey } from './posFloor';
import { tx } from '../i18n';

type Patch = Partial<PosSettingsValues>;
export const profiles = [
  { id: 'cafe', name: tx('Kafe'), description: tx('Masalar ve hızlı satış. Kişi sayısı sormadan başla.'),
    settings: { tableSales: true, quickSales: true, startPage: 'TABLES', askGuestCount: false, deliveryShortcut: false, showImages: true, fastPayment: true } },
  { id: 'restaurant', name: tx('Restoran'), description: tx('Masa, kişi sayısı, ayrı adisyonlar ve paket servis.'),
    settings: { tableSales: true, quickSales: true, startPage: 'TABLES', askGuestCount: true, deliveryShortcut: true, showImages: true, multiTicket: true, fastPayment: false } },
  { id: 'quick', name: tx('Hızlı servis'), description: tx('Doğrudan satış ve hızlı ödeme. Masa planı kapalı.'),
    settings: { tableSales: false, quickSales: true, startPage: 'QUICK', askGuestCount: false, deliveryShortcut: false, showImages: true, fastPayment: true } },
  { id: 'delivery', name: tx('Paket servis'), description: tx('Masasız satış, paket kısayolu ve hızlı ödeme.'),
    settings: { tableSales: false, quickSales: true, startPage: 'QUICK', askGuestCount: false, deliveryShortcut: true, showImages: true, fastPayment: true } },
] as const satisfies readonly { id: string; name: string; description: string; settings: Patch }[];

export function applyProfile(profile: typeof profiles[number], layer: Patch, allowed?: readonly SettingKey[]): Patch {
  const patch: Patch = { multiTicket: false, ...profile.settings };
  for (const key of Object.keys(patch) as SettingKey[]) {
    if (allowed && !allowed.includes(key)) delete patch[key];
  }
  return { ...layer, ...patch };
}
