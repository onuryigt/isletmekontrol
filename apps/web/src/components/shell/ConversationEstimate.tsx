import { Alert } from '@mui/material';
import { useSession } from '../../lib/session';
import { useAiOverview, useConversations } from '../../lib/ai';
import { currentLocale, t } from '../../i18n';

export function estimateConversations(balance: number, used: number, limit: number | null, costs: number[]) {
  const paid = costs.filter((cost) => cost > 0);
  const available = Math.max(0, Math.min(balance, limit === null ? balance : limit - used));
  return paid.length ? Math.floor(available * paid.length / paid.reduce((sum, n) => sum + n, 0)) : null;
}

export function ConversationEstimate() {
  const { view } = useSession();
  const data = useAiOverview(!view).data;
  // Önceki sürümler yalnızca serbest soru yetkisini döndürebiliyor.
  const enabled = !view && (data?.features?.assistant ?? data?.features?.freeText === true);
  const conversations = useConversations({}, enabled && !!data?.features.freeText && !data.ownKey).data;
  if (!enabled || !data) return null;
  const paidFeatures = data.features.freeText || data.features.document || data.features.invoiceRead;
  if (data.ownKey && paidFeatures) return (
    <Alert severity="info">{t('{saglayici} hesabınız ücretlendirilebilir. Paket kredisi kullanılmaz.', { saglayici: data.ownKey.label })}</Alert>
  );
  if (!paidFeatures) return <Alert severity="info">{t('Kredili konuşmalar kapalı. Hazır sorular ücretsizdir.')}</Alert>;
  if (!data.features.freeText || !conversations?.items || !data.me) return null;
  const count = estimateConversations(data.balance.balance, data.me.used, data.me.limit, conversations.items.map((row) => row.creditsUsed));
  return <Alert severity="info" sx={{ mb: 2 }}>
    {count === null ? t('Konuşma tahmini için henüz kredili görüşme yok.') :
      t('Tahmini konuşma sayısı {n} · Son kredili görüşmelerinizin ortalamasına ve kalan kullanım hakkınıza göre.', { n: count.toLocaleString(currentLocale()) })}
    {' '}{t('Hazır sorular ücretsizdir.')}
  </Alert>;
}
