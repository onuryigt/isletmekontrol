/** Platform panelinde görünen durum adları (API'nin makine değerleri → Türkçe). */
import type { EffectiveState } from './platformApi';

type Color = 'default' | 'success' | 'warning' | 'error' | 'info';

export const STATE_REASON: Record<string, string> = {
  CLOSING: 'kapatılıyor',
  MANUAL: 'elle',
  TRIAL_ENDED: 'deneme bitti',
  TRIAL_NOT_AVAILABLE: 'deneme hakkı yok',
  SUBSCRIPTION_ENDED: 'abonelik bitti',
};

export function stateLabel(e: EffectiveState): { label: string; color: Color } {
  const reason = e.reason ? ` (${STATE_REASON[e.reason] ?? e.reason})` : '';
  switch (e.status) {
    case 'TRIAL':
      return { label: 'Deneme', color: 'info' };
    case 'ACTIVE':
      return { label: 'Aktif', color: 'success' };
    case 'READ_ONLY':
      return { label: `Salt okunur${reason}`, color: 'warning' };
    case 'SUSPENDED':
      return { label: 'Askıda', color: 'error' };
    default:
      return { label: String(e.status), color: 'default' };
  }
}

export const SUB_STATUS: Record<string, string> = {
  ACTIVE: 'Aktif',
  PAST_DUE: 'Ödeme gecikti',
  CANCELED: 'İptal edildi',
};

export const PAYMENT_STATUS: Record<string, { label: string; color: Color }> = {
  PENDING: { label: 'Bekliyor', color: 'default' },
  SUCCEEDED: { label: 'Başarılı', color: 'success' },
  FAILED: { label: 'Başarısız', color: 'error' },
};

export const PAYMENT_KIND: Record<string, string> = {
  NEW: 'İlk ödeme',
  RENEWAL: 'Yenileme',
  UPGRADE: 'Şube artışı',
  CARD_UPDATE: 'Kart değişikliği',
  AI_CREDITS: 'Yapay zekâ kredisi',
};

export const INVOICE_STATUS: Record<string, { label: string; color: Color }> = {
  PENDING: { label: 'Sırada', color: 'default' },
  ISSUED: { label: 'Kesildi', color: 'success' },
  FAILED: { label: 'Kesilemedi', color: 'error' },
  MANUAL: { label: 'Elle kesilecek', color: 'warning' },
};

export const NOTICE_KIND: Record<string, string> = {
  RECEIPT: 'Ödeme makbuzu',
  PAYMENT_FAILED: 'Ödeme alınamadı',
  TRIAL_ENDING: 'Deneme bitiyor',
  ACCESS_ENDED: 'Erişim bitti',
  CARD_EXPIRING: 'Kartın süresi doluyor',
};

export function label(map: Record<string, string>, key: string | null | undefined): string {
  if (!key) return '—';
  return map[key] ?? key;
}
