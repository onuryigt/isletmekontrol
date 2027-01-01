import { Alert } from '@mui/material';

import { t } from '../../../i18n';
import type { AiOverview } from '../../../lib/ai';

/**
 * Kredi şu an işliyor mu? Sunucunun genel bakışından okunur: hesabın kendi
 * anahtarı varsa ya da bağlı sağlayıcı yoksa kredi düşülmez.
 */
export type CreditState = 'metered' | 'ownKey' | 'noProvider';
export const creditState = (o: Pick<AiOverview, 'ownKey' | 'providerAvailable'>): CreditState => (o.ownKey ? 'ownKey' : o.providerAvailable ? 'metered' : 'noProvider');

/** Kredi düşülmeyen durumu nedeniyle yazar; kredi işliyorsa çizilmez. */
export function CreditStateNote({ overview: o }: { overview: AiOverview }) {
  const state = creditState(o);
  if (state === 'metered') return null;
  return (
    <Alert severity="info">
      <strong>{t('Asistanda şu an kredi düşülmüyor.')}</strong>{' '}
      {state === 'ownKey'
        ? t('Asistan, belge okuma ve açıklamalar kendi {saglayici} anahtarınızla çalışır; ücretini sağlayıcı sizden alır. Menü ve şube kurulumu işlemleri yine kredi harcar.', { saglayici: o.ownKey!.label })
        : t('Yapay zekâ sağlayıcısı henüz bağlı değil. Hazır sorular kredisiz çalışır; serbest soru ve belge okuma sağlayıcı bağlanınca açılır ve kredi o zaman düşmeye başlar.')}
    </Alert>
  );
}
