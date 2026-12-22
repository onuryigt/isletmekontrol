import { useState } from 'react';
import { Alert, Button, Checkbox, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { ApiError } from '../../api/client';
import { t } from '../../i18n';
import { useSession } from '../../lib/session';
import { CreditHeader, ModelQuote, useQuote, useSetupWallet } from './pos/SetupWallet';

type Fields = { name?: string; sector?: string };
type Draft = Fields & { services: ('tables' | 'delivery' | 'counter' | 'qr')[] };
type Props = { branchId: string; onApply(draft: Fields): void };

export function BusinessIntake(props: Props) {
  const { accountId, user, view } = useSession();
  if (view) return null;
  return <Intake key={JSON.stringify([accountId, user?.id, props.branchId])} {...props} />;
}

function Intake({ branchId, onApply }: Props) {
  const { api } = useSession();
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [result, setResult] = useState<Draft>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const query = useSetupWallet(open ? branchId : '');
  const wallet = query.isError ? undefined : query.data;
  const quote = useQuote(wallet, 'guide');
  const text = description.normalize('NFKC').trim();
  const blocked = /@|:\/\/|www\.|\b[\w-]+\.[a-z]{2,}\b|(?:\d[\s().+-]*){4}|\b(?:bearer|sk-|ipc_|ikpos_)|(?:pin|şifre|parola|token|anahtar|kod)\w*\s*[:=]|[\w-]{24,}|[<>]/iu.test(text) || text.length > 400;
  const hints = {
    tables: t('Masalar ve salonlar'), delivery: t('Paket servis'),
    counter: t('Hızlı satış'), qr: t('QR menü'),
  };
  function clear() {
    setError('');
    setResult(undefined);
    quote.setConsent(false);
  }
  async function suggest() {
    if (blocked || busy || !wallet?.enabled || text.length < 3) return;
    const order = quote.begin();
    if (!order) return;
    setBusy(true);
    clear();
    try {
      const draft = await api.post<Draft>('/pos/onboarding/' + encodeURIComponent(branchId) + '/ai/business', {
        ...order.charge, description: text,
      });
      if (!draft || !Array.isArray(draft.services) || draft.services.some(s => !Object.hasOwn(hints, s)) ||
          !(draft.name || draft.sector) || [draft.name, draft.sector].some(v => v !== undefined &&
            (typeof v !== 'string' || !v || (!wallet.demo && !text.includes(v))))) throw new Error();
      setResult(draft);
    } catch (e) {
      setError(e instanceof ApiError && [400, 402, 403, 409].includes(e.status) ? e.message
        : t('Öneri alınamadı. Elle kuruluma devam edebilirsiniz.'));
    } finally {
      await order.finish();
      setBusy(false);
    }
  }
  if (!open) return <Button variant="outlined" sx={{ minHeight: 44, mb: 2 }} onClick={() => setOpen(true)}>
    {t('İşletmemi asistana anlat')}
  </Button>;
  return <Stack spacing={1.5} sx={{ p: 2, mb: 2, borderRadius: 2, border: 1, borderColor: 'divider' }}>
    <CreditHeader query={query} />
    {wallet?.enabled && <>
      <TextField label={t('İşletmenizi kısaca anlatın')} multiline minRows={2} disabled={busy}
        value={description} placeholder={t('Örneğin Kıyı Kahve bir kafe. Masaya servis ve paket servis yapıyoruz.')}
        onChange={e => { clear(); setDescription(e.target.value); }}
        slotProps={{ htmlInput: { maxLength: 400 } }} error={blocked}
        helperText={t('Çalışan adı, iletişim bilgisi, vergi numarası veya şifre yazmayın.')} />
      <ModelQuote quote={quote} busy={busy} onChange={clear} />
      <FormControlLabel control={<Checkbox checked={quote.consent} disabled={busy || !!quote.problem || blocked || text.length < 3}
        onChange={e => quote.setConsent(e.target.checked)} />} label={wallet.demo
          ? t('Yerel öneri için gösterilen deneme kredisinin kullanımını onaylıyorum.')
          : t('Açıklamanın {recipient} gönderilmesini ve gösterilen kredi tutarını onaylıyorum.', { recipient: quote.recipient })} />
      <Button variant="outlined" onClick={() => void suggest()} disabled={busy || !quote.consent || blocked || text.length < 3}>
        {busy ? t('Öneri hazırlanıyor…') : t('Öneri al')}
      </Button>
    </>}
    {error && <Alert severity="error">{error}</Alert>}
    {result && <Stack spacing={1} role="status">
      {result.name && <Typography>{t('İşletme adı')} · {result.name}</Typography>}
      {result.sector && <Typography>{t('Sektör')} · {result.sector}</Typography>}
      {!!result.services.length && <Typography>{t('Önerilen kurulum adımları')} · {result.services.map(s => hints[s]).join(' · ')}</Typography>}
      <Button variant="contained" onClick={() => {
        onApply({ ...(result.name ? { name: result.name } : {}), ...(result.sector ? { sector: result.sector } : {}) });
        clear(); setDescription(''); setOpen(false);
      }}>{t('Formu doldur ve kontrol et')}</Button>
    </Stack>}
    <Button disabled={busy} onClick={() => { clear(); setDescription(''); setOpen(false); }}>{t('Kapat')}</Button>
  </Stack>;
}
