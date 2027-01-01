import { Alert } from '@mui/material';
import { useAiOverview, useConversations } from '../../lib/ai';
import { currentLocale, t } from '../../i18n';

export function estimateConversations(balance: number, used: number, limit: number | null, costs: number[]) {
  const paid = costs.filter((cost) => cost > 0);
  const available = Math.max(0, Math.min(balance, limit === null ? balance : limit - used));
  return paid.length ? Math.floor(available * paid.length / paid.reduce((sum, n) => sum + n, 0)) : null;
}

export function ConversationEstimate() {
  const data = useAiOverview().data;
  const conversations = useConversations({}, !!data?.features?.freeText && !data.ownKey).data;
  if (!data?.features) return null;
  // Kendi anahtarıyla konuşma kredi harcamaz: kalan krediden tahmin yapılmaz.
  if (data.ownKey) return <Alert severity="info" sx={{ mb: 2 }}>{t('Asistanda şu an kredi düşülmüyor.')}</Alert>;
  if (!data.features.freeText) return <Alert severity="info">{t('Kredili konuşmalar kapalı. Hazır sorular ücretsizdir.')}</Alert>;
  if (!conversations?.items || !data.me) return null;
  const count = estimateConversations(data.balance.balance, data.me.used, data.me.limit, conversations.items.map((row) => row.creditsUsed));
  return <Alert severity="info" sx={{ mb: 2 }}>
    {count === null ? t('Konuşma tahmini için henüz kredili görüşme yok.') :
      t('Tahmini konuşma sayısı {n} · Son kredili görüşmelerinizin ortalamasına ve kalan kullanım hakkınıza göre.', { n: count.toLocaleString(currentLocale()) })}
    {' '}{t('Hazır sorular ücretsizdir.')}
  </Alert>;
}
