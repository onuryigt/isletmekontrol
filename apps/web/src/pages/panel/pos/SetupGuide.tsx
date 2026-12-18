import { CreditHeader, ModelQuote, useQuote, useSetupWallet } from './SetupWallet';
import { Alert, Box, Button, Card, Checkbox, FormControlLabel, Stack, TextField, Typography } from '@mui/material';
import { useState } from 'react';
import { ApiError } from '../../../api/client';
import { useSession } from '../../../lib/session';

type Check = {
  key: string;
  title: string;
  status: 'configured' | 'missing' | 'blocked' | 'optional';
  detail: string;
  required: boolean;
};
type Step = { slug: string; title: string; keys: string[] };
type GuideProps = { branchId: string; checks: Check[]; steps: Step[]; trial: boolean; go(slug: string): void };
type Answer = { guidance: string; steps: string[] };

function localHint(checks: Check[], trial: boolean) {
  // The fiscal driver is a live-sale gate, not a prerequisite for an isolated rehearsal.
  const pending = checks.filter(c => (c.status === 'blocked' || c.status === 'missing') &&
    !(trial && !c.required && c.key === 'fiscal'));
  const first = pending.find(c => c.required && c.status === 'blocked')
    ?? pending.find(c => c.required)
    ?? pending.find(c => c.status === 'missing')
    ?? pending[0];
  if (!first) return trial
    ? { key: 'prova', text: 'Örnek bir satışla başlayın. İadeyi ve gün sonu tutarını aynı deneme hesabında doğrulayın.' }
    : { key: 'business', text: 'Önce seçili şubeyi kontrol edin ve ayarları yeniden sorgulayın.' };
  const prefix = first.required ? 'Öncelik' : 'Ek kontrol';
  return { key: first.key, text: prefix + ' · ' + first.title + '. ' + first.detail };
}

// Keep common credentials and contact details out of requests. The API enforces its own policy.
const sensitive = /@|:\/\/|www\.|\b[\w-]+\.[a-z]{2,}\b|(?:\d[\s().+-]*){4}|\b(?:bearer|sk-|ipc_|ikpos_)|(?:pin|şifre|parola|token|anahtar|kod)\w*\s*[:=]|[\w-]{24,}|[\x00-\x08\x0b\x0c\x0e-\x1f<>]/iu;

export function SetupGuide(props: GuideProps) {
  const { accountId, user, view } = useSession();
  // Discard the question, consent and any late response when the branch or setup state changes.
  const key = JSON.stringify([accountId, user?.id, !!view, props.branchId, props.trial, props.checks]);
  return <Guide key={key} {...props} />;
}

function Guide({ branchId, checks, steps, trial, go }: GuideProps) {
  const { api, view } = useSession();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState('');
  const walletQuery = useSetupWallet(branchId);
  const wallet = view || walletQuery.isError ? undefined : walletQuery.data;
  const quote = useQuote(wallet, 'guide');
  const { consent, setConsent } = quote;
  const [answer, setAnswer] = useState<Answer>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const enabled = !!wallet?.enabled;
  const blocked = sensitive.test(question.normalize('NFKC')) || question.length > 400;
  const hint = localHint(checks, trial);
  const target = steps.find(step => step.keys.includes(hint.key) || step.slug === hint.key);
  const suggested = stepsFor(answer?.steps ?? [], checks, steps);

  function edit(value: string) {
    setQuestion(value);
    setAnswer(undefined);
    setError('');
    setConsent(false);
  }

  async function ask() {
    if (!enabled || !open || !consent || blocked || busy) return;
    const order = quote.begin();
    if (!order) return;
    setBusy(true);
    setAnswer(undefined);
    setError('');
    try {
      const result = await api.post<Answer>('/pos/onboarding/' + encodeURIComponent(branchId) + '/ai/guide', {
        ...order.charge, ...(!wallet?.demo && question.trim() ? { question: question.trim() } : {}),
      });
      if (!result.guidance?.trim() || !Array.isArray(result.steps) || !stepsFor(result.steps, checks, steps).length) {
        throw new Error();
      }
      setAnswer(result);
    } catch (e) {
      setError(e instanceof ApiError && [400, 402, 403, 409].includes(e.status) ? e.message
        : e instanceof ApiError && e.status === 429 ? 'İstek sınırına ulaşıldı. Daha sonra yeniden deneyin.'
        : 'Öneri alınamadı. Yerel öneriyle kuruluma devam edebilirsiniz.');
    } finally {
      await order.finish();
      setBusy(false);
    }
  }

  return <Card component="section" aria-label="Kurulum rehberi" sx={{ p: 2 }}>
    <Stack spacing={1.5}>
      <Stack direction={{ xs: 'column', sm: 'row' }} alignItems={{ sm: 'center' }} gap={1}>
        <Box sx={{ flex: 1 }}>
          <Typography component="h2" variant="h6" fontWeight={650}>Kurulum asistanı</Typography>
          <Typography variant="body2" color="text.secondary">
            {enabled && quote.model
              ? (wallet?.demo ? 'Örnek öneri' : quote.model.label) + ' · ' + quote.cost + (wallet?.demo ? ' deneme kredisi' : ' kredi / öneri')
              : 'Şubenin kayıtlı ayarlarına göre ilerleyin.'}
          </Typography>
        </Box>
        {enabled && <Button variant="contained" disabled={busy} aria-expanded={open} sx={{ minHeight: 44 }}
          onClick={() => { edit(''); setOpen(!open); }}>{open ? 'Asistanı kapat' : wallet?.demo ? 'Örnek öneriyi dene' : 'Yapay zekâya sor'}</Button>}
      </Stack>
      <CreditHeader query={walletQuery} />
      <Stack direction={{ xs: 'column', md: 'row' }} justifyContent="space-between" alignItems={{ md: 'center' }} gap={1}>
        <Box>
          <Typography component="h2" variant="subtitle1" fontWeight={600}>Yerel öneri</Typography>
          <Typography variant="body2">{hint.text}</Typography>
        </Box>
        <Stack direction="row" gap={1} flexWrap="wrap">
          {target && <Button sx={{ minHeight: 44 }} onClick={() => go(target.slug)}>{target.title} adımını aç</Button>}
        </Stack>
      </Stack>
      {enabled && open && <Stack spacing={1.5} sx={{ pt: 2, borderTop: 1, borderColor: 'divider' }}>
        {wallet?.demo ? <Typography variant="body2">Şubenin kontrol listesine göre yerel bir öneri hazırlanır.</Typography> : <>
        <Stack direction="row" gap={1} flexWrap="wrap">
          {['İlk satış için ne eksik?', 'Menüyü nasıl eklerim?', 'Paket servis hazır mı?'].map(prompt =>
            <Button key={prompt} variant="outlined" disabled={busy} onClick={() => edit(prompt)}>{prompt}</Button>)}
        </Stack>
        <TextField label="Kurulum sorusu (isteğe bağlı)" value={question} onChange={e => edit(e.target.value)}
          placeholder="Örneğin, paket servis için hangi ayarları kontrol etmeliyim?"
          multiline maxRows={4} error={blocked} disabled={busy} autoComplete="off"
          helperText={(blocked ? 'Soruyu kısaltın veya hassas bilgileri çıkarın. ' : '') +
            'Kişisel veri, bağlantı, anahtar, kod veya şifre yazmayın. ' + question.length + '/400'} />
        <Typography variant="body2" color="text.secondary">
          Soruyu boş bırakırsanız asistan sıradaki adımları önerir. Ayarları değiştiremez veya satış başlatamaz.
        </Typography>
        </>}
        <ModelQuote quote={quote} busy={busy} onChange={() => { setAnswer(undefined); setError(''); }} />
        <FormControlLabel control={<Checkbox disabled={busy || blocked || !!quote.problem} checked={consent} onChange={e => setConsent(e.target.checked)} />}
          label={wallet?.demo ? 'Yerel öneri için gösterilen deneme kredisinin kullanımını onaylıyorum.' :
            `Sorumun ve şubenin kurulum durumunun ${quote.recipient} gönderilmesini ve gösterilen kredi tutarını onaylıyorum.`} />
        <Button variant="contained" sx={{ minHeight: 44, alignSelf: 'flex-start' }} onClick={() => void ask()}
          disabled={!consent || blocked || busy}>{busy ? 'Öneri hazırlanıyor…' : 'Öneri al'}</Button>
        {error && <Alert severity="warning">{error}</Alert>}
        {answer && <Box role="status" sx={{ p: 1.5, borderRadius: 1, bgcolor: 'action.hover' }}>
          <Typography fontWeight={600}>{wallet?.demo ? 'Yerel deneme önerisi' : 'Yapay zekâ önerisi'}</Typography>
          <Typography sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{answer.guidance}</Typography>
          <Stack direction="row" flexWrap="wrap" gap={1} sx={{ mt: 1 }}>
            {suggested.map((step, i) => <Button variant="outlined" key={step.slug} sx={{ minHeight: 44 }}
              onClick={() => go(step.slug)}>{i + 1}. {step.title} adımına git</Button>)}
          </Stack>
        </Box>}
      </Stack>}
    </Stack>
  </Card>;
}

// Only branch checks mapped to known workflow steps become buttons. Never use provider text as a URL.
function stepsFor(keys: string[], checks: Check[], steps: Step[]) {
  const result: Step[] = [];
  for (const key of keys.slice(0, 3)) {
    if (!checks.some(c => c.key === key)) continue;
    const step = steps.find(s => s.keys.includes(key));
    if (step && !result.includes(step)) result.push(step);
  }
  return result;
}
