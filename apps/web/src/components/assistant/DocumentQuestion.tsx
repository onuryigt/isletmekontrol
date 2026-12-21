import FileIcon from '@mui/icons-material/InsertDriveFileOutlined';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Stack, TextField, Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { currentLocale, t } from '../../i18n';
import { AI_INVALIDATE, type AskResponse, fmtCredits } from '../../lib/ai';
import { fmtBytes } from '../../lib/reportDelivery';
import { useSession } from '../../lib/session';
import { type DocumentChoice, type DocumentLimits, type DocumentQuote, prepareQuestion, sendQuestion, validFile } from './documentRequest';

type Props = {
  limits: DocumentLimits;
  choice: DocumentChoice;
  conversationId: string | null;
  initialText: string;
  onClose(): void;
  onAnswer(result: AskResponse): void;
};

// Bir çekmece kapatılıp yeniden açılsa da süren bir yüklemeyi tekrarlamayın.
// Dosya, soru ve onay bilgisi sorgu önbelleğine veya tarayıcı deposuna yazılmaz.
const uploading = new Set<string>();

export function DocumentQuestion({ limits, choice, conversationId, initialText, onClose, onAnswer }: Props) {
  const { api, accountId, user } = useSession();
  const client = useQueryClient();
  const scope = JSON.stringify([accountId, user?.id]);
  const [file, setFile] = useState<File>();
  const [text, setText] = useState(initialText);
  const [quote, setQuote] = useState<DocumentQuote>();
  const [approved, setApproved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'check' | 'upload'>();
  const picker = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const question = text.trim();
  const ready = !!file && !!question && question.length <= limits.maxTextLength;
  const enough = !!quote && quote.available >= quote.maxCredits;
  const [unknown, setUnknown] = useState(false);
  const summary = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  useEffect(() => {
    if (quote) summary.current?.focus();
  }, [quote]);

  function edit(message = '') {
    setQuote(undefined);
    setApproved(false);
    setError(message);
  }

  useEffect(() => {
    if (!quote || busy) return;
    const expire = () => {
      if (Date.now() >= quote.until && !inFlight.current) edit(t('Onay süresi doldu. Kredi tutarını yeniden kontrol edin.'));
    };
    const timer = window.setTimeout(expire, Math.max(0, quote.until - Date.now()));
    document.addEventListener('visibilitychange', expire);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', expire);
    };
  }, [quote, busy]);

  function choose(next: File) {
    edit();
    if (!validFile(next, limits)) {
      setFile(undefined);
      setError(next.size > limits.maxBytes ? t('Dosya çok büyük.') : t('Bu dosya boş veya desteklenmiyor.'));
      return;
    }
    setFile(next);
  }

  async function check() {
    if (unknown || inFlight.current || !ready || !file || quote) return;
    if (uploading.has(scope)) return edit(t('Devam eden bir belge işleminiz var.'));
    inFlight.current = true;
    setBusy('check');
    edit();
    try {
      const result = await prepareQuestion(api, file, question, conversationId, choice, () => mounted.current);
      setQuote(result);
    } catch (e) {
      setError(e instanceof ApiError && [400, 402, 403, 413, 429].includes(e.status)
        ? e.message : t('Tutar doğrulanamadı. Dosyanız gönderilmedi.'));
    } finally {
      inFlight.current = false;
      setBusy(undefined);
    }
  }

  async function confirm() {
    if (unknown || inFlight.current || !file || !ready || !quote || !approved || !enough) return;
    if (Date.now() >= quote.until) return edit(t('Onay süresi doldu. Kredi tutarını yeniden kontrol edin.'));
    if (uploading.has(scope)) return edit(t('Devam eden bir belge işleminiz var.'));
    inFlight.current = true;
    uploading.add(scope);
    setBusy('upload');
    setApproved(false);
    try {
      const answer = await sendQuestion(api, file, question, conversationId, quote);
      if (mounted.current) onAnswer(answer);
    } catch (e) {
      if (e instanceof ApiError && [400, 402, 403, 409, 413, 415, 422, 429].includes(e.status)) {
        edit(e.message);
      } else {
        setUnknown(true);
        edit(t('İşlem sonucu doğrulanamadı. Yeniden göndermeden önce konuşma geçmişini ve kredi hareketlerini kontrol edin.'));
      }
    } finally {
      inFlight.current = false;
      uploading.delete(scope);
      setBusy(undefined);
      for (const key of AI_INVALIDATE) void client.invalidateQueries({ queryKey: [key] });
    }
  }

  return (
    <Dialog open fullWidth maxWidth="xs" aria-labelledby="document-title" onClose={busy === 'upload' ? undefined : onClose}
      sx={{ '& .MuiDialog-paper': { m: 1.5, width: 'calc(100% - 24px)', maxHeight: 'calc(100% - 24px)' } }}>
      <DialogTitle id="document-title">{quote ? t('Kredi onayı') : t('PDF veya fotoğraf hakkında sor')}</DialogTitle>
      <DialogContent>
        {unknown ? <Alert severity="warning">{error}</Alert> : <Stack spacing={1.5} sx={{ overflowWrap: 'anywhere' }}>
          {!quote && <Typography variant="body2" color="text.secondary">
            {t('Yalnızca sohbet yanıtı alırsınız. Fatura, stok veya cari kaydı oluşturulmaz.')}
          </Typography>}
          <Stack spacing={1} sx={{ p: 1.5, bgcolor: 'action.hover', borderRadius: 2 }}>
            {file && <Typography variant="body2" fontWeight={600}><bdi>{file.name}</bdi> · {fmtBytes(file.size)}</Typography>}
            {!quote && <>
              <Button variant="outlined" disabled={!!busy} startIcon={<FileIcon />} sx={{ minHeight: 44 }}
                onClick={() => picker.current?.click()}>{file ? t('Dosyayı değiştir') : t('Dosya seç')}</Button>
              <input ref={picker} type="file" hidden accept={limits.accept} disabled={!!busy} onChange={e => {
                const next = e.target.files?.[0];
                e.target.value = '';
                if (next && !inFlight.current) choose(next);
              }} />
              <Typography variant="caption" color="text.secondary">
                {t('En fazla {boyut} · PDF en fazla {sayfa} sayfa', { boyut: fmtBytes(limits.maxBytes), sayfa: limits.maxPages })}
              </Typography>
            </>}
            {quote && <Typography variant="body2" dir="auto" sx={{ whiteSpace: 'pre-wrap' }}>{question}</Typography>}
          </Stack>
          {!quote ? <>
            <TextField inputRef={input} label={t('Sorunuzu yazın')} value={text} multiline minRows={2} maxRows={5} disabled={!!busy}
              onChange={e => { setText(e.target.value); setError(''); }} error={question.length > limits.maxTextLength}
              helperText={text.length + ' / ' + limits.maxTextLength} slotProps={{ htmlInput: { maxLength: limits.maxTextLength } }} />
            <Typography variant="body2">{t('Ön kontrol ücretsizdir. Dosya yalnızca onayınızdan sonra gönderilir.')}</Typography>
            <Typography variant="caption" color="text.secondary">{t('Hassas bilgileri göndermeden önce gizleyin.')}</Typography>
          </> : <>
            <Box ref={summary} tabIndex={-1} role="status" sx={{ outlineOffset: 2, fontVariantNumeric: 'tabular-nums' }}>
              <Typography variant="body2">{t('Bu işlem için en fazla')}</Typography>
              <Typography variant="h5" fontWeight={700}>{fmtCredits(quote.maxCredits)}</Typography>
              <Typography variant="body2">{t('Kullanılabilir kredi')} · {fmtCredits(quote.available)}</Typography>
              <Typography variant="body2">{t('Gönderileceği yer')} · <bdi>{quote.recipient}</bdi></Typography>
              <Typography variant="body2">{t('Geçerlilik saati')} · {new Date(quote.until).toLocaleTimeString(currentLocale())}</Typography>
            </Box>
            {!enough ? <Alert severity="warning">{t('Bu işlem için yeterli krediniz yok.')}</Alert> :
              <FormControlLabel sx={{ alignItems: 'flex-start', '& .MuiTypography-root': { pt: 1, fontSize: '0.9rem' } }}
                control={<Checkbox checked={approved} disabled={!!busy} onChange={e => setApproved(e.target.checked)} />}
                label={t('Dosyanın ve sorunun gönderilmesini, bu işlem için en fazla {tutar} harcanmasını onaylıyorum.', { tutar: fmtCredits(quote.maxCredits) })} />}
          </>}
          {error && <Alert severity="warning">{error}</Alert>}
        </Stack>}
      </DialogContent>
      <DialogActions disableSpacing sx={{ p: 2, pt: 1, '@media (max-width: 359px)': { '& .MuiButton-contained': { width: '100%' } }, flexWrap: 'wrap', gap: 1, '& button': { minHeight: 44 } }}>
        <Button onClick={onClose} disabled={busy === 'upload'}>{unknown ? t('Kapat') : t('Vazgeç')}</Button>
        {quote && <Button onClick={() => { edit(); requestAnimationFrame(() => input.current?.focus()); }} disabled={!!busy}>{t('Düzenle')}</Button>}
        {unknown ? null : quote ? <Button key="send" variant="contained" onClick={() => void confirm()} disabled={!!busy || !approved || !enough}>
          {busy ? t('Belge inceleniyor…') : t('Onayla ve gönder')}
        </Button> : <Button key="check" variant="contained" onClick={() => void check()} disabled={!!busy || !ready}>
          {busy ? t('Kontrol ediliyor…') : t('Kredi tutarını göster')}
        </Button>}
      </DialogActions>
    </Dialog>
  );
}
