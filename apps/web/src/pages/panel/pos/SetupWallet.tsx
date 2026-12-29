import { Alert, Box, Button, Stack, TextField, Typography } from '@mui/material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { AI_PATH } from '../../../lib/ai';
import { can } from '../../../lib/permissions';
import { useAccess, useSession } from '../../../lib/session';
import { t, currentLocale } from '../../../i18n';

type Feature = 'guide' | 'extract' | 'style';
type Provider = 'openai' | 'claude' | 'gemini' | `custom${1|2|3|4|5}`;
type Model = {
  provider?: Provider; providerName?: string; providerRevision?: number;
  id: string; label: string; feature: Feature; credits: number;
};

function recipientFor(model?: Model): string {
  if (!model) return '';
  if (model.provider === 'openai' || model.provider === undefined) return t('OpenAI’a');
  if (model.feature === 'style') return '';
  if (model.provider === 'claude') return t('Anthropic Claude hizmetine');
  if (model.provider === 'gemini') return t('Google Gemini hizmetine');
  if (!/^custom[1-5]$/.test(model.provider) || typeof model.providerName !== 'string' || !model.providerName.trim()
    || !Number.isSafeInteger(model.providerRevision) || (model.providerRevision ?? -1) < 0) return '';
  return t('«{ad}» hizmetine', { ad: model.providerName.trim() });
}
export type SetupWallet = {
  demo?: boolean; enabled: boolean; reason: string | null; balance: number; low: boolean; period: string;
  memberRemaining: number | null; reserved: number; models: Model[];
};
type Charge = { providerRevision?: number; requestId: string; model: string; expectedCredits: number; consent: true };
const credits = (n: number) => t('{n} kredi', { n: n.toLocaleString(currentLocale()) });

export function useSetupWallet(branchId: string) {
  const { api, accountId, user, view } = useSession();
  return useQuery({
    queryKey: ['setup-ai', accountId, branchId, user?.id],
    enabled: !!branchId && !!accountId && !view,
    queryFn: () => api.get<SetupWallet>('/pos/onboarding/' + encodeURIComponent(branchId) + '/ai'),
    staleTime: 0, retry: false, refetchOnWindowFocus: true,
  });
}

export function CreditHeader({ query }: { query: ReturnType<typeof useSetupWallet> }) {
  const { data: access } = useAccess();
  const { view } = useSession();
  const wallet = query.data;
  if (view) return null;
  if (query.isPending) return <Typography variant="body2">{t('Kredi bakiyesi kontrol ediliyor…')}</Typography>;
  if (query.isError || !wallet) return <Alert severity="warning" action={
    <Button disabled={query.isFetching} onClick={() => void query.refetch()}>{t('Tekrar dene')}</Button>
  }>{t('Kredi bilgisi alınamadı. Elle kuruluma devam edebilirsiniz.')}</Alert>;
  if (!Number.isFinite(wallet.balance) || (!wallet.enabled && !wallet.models?.length)) {
    return <Typography color="text.secondary" variant="body2">{wallet.reason || t('Bu şubede yapay zekâ kapalı.')}{' '}{t('Elle kuruluma devam edebilirsiniz.')}</Typography>;
  }
  return <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, px: 2, py: 1.5 }}>
    {wallet.demo && <Typography variant="body2" sx={{ mb: 1 }}>
      {t('Yerel deneme · Gerçek veri girmeyin. Öneriler örnektir. Dış sağlayıcıya istek gitmez, gerçek kredi harcanmaz.')}
    </Typography>}
    <Stack direction="row" alignItems="center" gap={1.5} flexWrap="wrap">
      <Box sx={{ flex: '1 1 155px' }}>
        <Typography variant="body2" color="text.secondary">{wallet.demo ? t('Deneme bakiyesi') : t('Ortak bakiye')} · {wallet.period}</Typography>
        <Typography fontWeight={700} fontSize={20} sx={{ fontVariantNumeric: 'tabular-nums' }}>
          {credits(wallet.balance)}
        </Typography>
      </Box>
      {wallet.memberRemaining != null && <Box sx={{ flex: '1 1 140px' }}>
        <Typography variant="body2" color="text.secondary">{t('Kişisel limitten kalan')}</Typography>
        <Typography fontWeight={600}>{credits(wallet.memberRemaining)}</Typography>
      </Box>}
      {can(access, 'AI_USE') && can(access, 'AI_MANAGE') &&
        <Button href={AI_PATH + '?sekme=kredi'} target="_blank" rel="noopener noreferrer" variant="outlined" size="small">{t('Kredi hareketleri')}</Button>}
    </Stack>
    {wallet.reserved > 0 && <Typography variant="body2">{t('{kredi} devam eden işlemlere ayrıldı.', { kredi: credits(wallet.reserved) })}</Typography>}
    {wallet.balance === 0 && <Typography variant="body2" color="warning.main">{t('Kullanılabilir kredi kalmadı.')}</Typography>}
    {wallet.low && wallet.balance > 0 && <Typography variant="body2" color="warning.main">{t('Ortak bakiye azalıyor.')}</Typography>}
    {!wallet.enabled && <Typography variant="body2" sx={{ mt: 1 }}>{wallet.reason || t('Bu şubede yapay zekâ kapalı.')}</Typography>}
  </Box>;
}

// Protect even a double tap before React rerenders or a remount with a pending request.
// No images, questions or credentials are stored in the query/mutation cache.
const pending = new Set<string>();
function requestId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (n, i) => ([4, 6, 8, 10].includes(i) ? '-' : '') + n.toString(16).padStart(2, '0')).join('');
}
export function useQuote(wallet: SetupWallet | undefined, feature: Feature, units = 1) {
  const client = useQueryClient();
  const { accountId } = useSession();
  const [preferred, setPreferred] = useState('');
  const [approved, approve] = useState('');
  const [busyElsewhere, setBusyElsewhere] = useState(false);
  const models = (wallet?.models ?? []).filter(m => m.feature === feature && m.id && Number.isSafeInteger(m.credits) && m.credits > 0);
  const model = models.find(m => m.id === preferred) ?? models[0];
  const recipient = recipientFor(model);
  const cost = (model?.credits ?? 0) * units;
  const problem = !wallet?.enabled || !model ? t('Bu işlem için model kullanılamıyor.')
    : !recipient ? t('Sağlayıcı bilgileri eksik. Model listesini yenileyin.')
    : !Number.isFinite(wallet.balance) || wallet.balance < cost ? t('Ortak bakiye bu işlem için yetersiz.')
    : wallet.memberRemaining != null && wallet.memberRemaining < cost ? t('Kalan kişisel limitiniz bu işlem için yetersiz.')
    : '';
  const id = JSON.stringify([feature, wallet?.demo, wallet?.period, model?.provider, recipient, model?.providerRevision, model?.id, cost, units]);
  const consent = !problem && approved === id;
  const setConsent = (value: boolean) => approve(value ? id : '');
  function select(value: string) {
    setPreferred(value);
    setConsent(false);
  }
  function begin() {
    const key = accountId || '';
    if (!consent) return null;
    setBusyElsewhere(pending.has(key));
    if (pending.has(key)) return null;
    const charge: Charge = { requestId: requestId(), model: model.id, expectedCredits: cost, consent: true };
    if (model.provider?.startsWith('custom')) charge.providerRevision = model.providerRevision;
    pending.add(key);
    setConsent(false);
    // Uzun menü parça parça okunur: her parça kendi kimliği ve kendi tutarıyla gider, toplamı onaylanan tutardır.
    const part = (n: number): Charge => ({ ...charge, requestId: requestId(), expectedCredits: model.credits * n });
    return { charge, part, async finish() {
      try {
        // The server settles credits, including failures and any reservations.
        await Promise.all(['setup-ai', 'ai', 'ai-usage'].map(name =>
          client.invalidateQueries({ queryKey: [name, accountId] })));
      } finally { pending.delete(key); }
    } };
  }
  return { recipient, busyElsewhere, model, models, units, cost, problem, select, consent, setConsent, begin };
}

export function ModelQuote({ quote, busy, onChange }: {
  quote: ReturnType<typeof useQuote>; busy: boolean; onChange?(): void;
}) {
  const { model, models, cost, units, problem } = quote;
  return <Stack gap={1}>
    {model && <Stack direction={{ xs: 'column', sm: 'row' }} gap={1.5} alignItems={{ sm: 'center' }}>
      <TextField select size="small" label={t('Yapay zekâ modeli')} disabled={busy} sx={{ flex: 1, minWidth: 0 }}
        slotProps={{ select: { native: true }, inputLabel: { shrink: true } }} value={model.id}
        onChange={e => { quote.select(e.target.value); onChange?.(); }}>
        {models.map(m => <option key={m.id} value={m.id}>{m.provider?.startsWith('custom') && m.providerName ? m.providerName + ' · ' : ''}{m.label} · {credits(m.credits * units)}</option>)}
      </TextField>
      <Box aria-live="polite">
        <Typography color="text.secondary" variant="body2">
          {units > 1 ? units + t(' fotoğraf × ') + credits(model.credits) : t('İşlem tutarı')}
        </Typography>
        <Typography fontWeight={700}>{credits(cost)}</Typography>
      </Box>
    </Stack>}
    {quote.busyElsewhere && <Alert severity="info">{t('Devam eden işlemin bitmesini bekleyip tekrar deneyin.')}</Alert>}
    {problem && <Alert severity="warning">{problem}</Alert>}
  </Stack>;
}
