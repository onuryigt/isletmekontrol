import FileIcon from '@mui/icons-material/InsertDriveFileOutlined';
import {
  Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle,
  FormControlLabel, Stack, TextField, Typography,
} from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { numberFormat, t } from '../../i18n';
import { AI_INVALIDATE, fmtCredits } from '../../lib/ai';
import { fmtBytes } from '../../lib/reportDelivery';
import { useSession } from '../../lib/session';
import {
  type DocumentLimits, type DocumentQuote, type DocumentStatus, contentType, pendingApproval,
  prepareQuestion, questionLabel, readStatus, sendQuestion, verifyStatus,
} from './documentRequest';

type Props = {
  limits: DocumentLimits | null;
  storageKey: string;
  model: string;
  conversationId: string | null;
  initialText: string;
  onClose(): void;
  onAnswer(id: string, resumed: boolean): void;
};

const STATUS_INTERVAL = 3000;
// Önceki oturumdan kalan onayda sunucu süre bildirmeden önceki üst sınır.
const RESUME_TTL_SECONDS = 600;
const renew = new Set(['AI_PRICE_CHANGED', 'AI_APPROVAL_EXPIRED', 'AI_APPROVAL_CLOSED', 'AI_APPROVAL_MISMATCH']);
const expired = () => t('Onay süresi doldu. Kredi tutarını yeniden kontrol edin.');
const unknown = () => t('İşlem sonucu doğrulanamadı. Yeniden göndermeden önce konuşma geçmişini ve kredi hareketlerini kontrol edin.');

export function DocumentQuestion({ limits, storageKey, model, conversationId, initialText, onClose, onAnswer }: Props) {
  const { api } = useSession();
  const client = useQueryClient();
  const [file, setFile] = useState<File>();
  const [pdf, setPdf] = useState(false);
  const [text, setText] = useState(initialText);
  const [quote, setQuote] = useState<DocumentQuote>();
  const [approved, setApproved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<'check' | 'upload'>();
  const [checking, setChecking] = useState(() => pendingApproval(storageKey));
  const [retry, setRetry] = useState(0);
  const [seconds, setSeconds] = useState(0);
  const picker = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const summary = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const mounted = useRef(false);
  const selected = useRef<File | undefined>(undefined);
  const question = text.trim();
  const ready = !!file && !!question && !!limits && question.length <= limits.questionMaxChars;
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  function edit(message = '') {
    setQuote(undefined);
    setApproved(false);
    setError(message);
  }

  useEffect(() => {
    if (!quote || checking || busy) return;
    summary.current?.focus();
    if (!quote.id) return;
    const tick = () => {
      const left = Math.ceil((quote.until - Date.now()) / 1000);
      if (left <= 0 && !inFlight.current) edit(expired());
      else setSeconds(left);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [quote, checking, busy]);

  async function choose(next: File) {
    if (!limits || inFlight.current) return;
    selected.current = next;
    edit();
    setFile(undefined);
    if (next.size > limits.maxBytes) return setError(t('Dosya çok büyük.'));
    const type = await next.slice(0, 12).arrayBuffer().then(contentType).catch(() => null);
    if (selected.current !== next || !mounted.current) return;
    if (!type || !limits.types.includes(type)) return setError(t('Bu dosya boş veya desteklenmiyor.'));
    setPdf(type === 'application/pdf');
    setFile(next);
  }

  async function check(message = '') {
    if (inFlight.current || !ready || !file || !limits || checking) return;
    const pending = pendingApproval(storageKey);
    if (pending) return setChecking(pending);
    inFlight.current = true;
    setBusy('check');
    edit();
    try {
      const q = await prepareQuestion(api, file, question, conversationId, model, limits, () => mounted.current);
      setQuote(q);
      setError(message);
    } catch (e) {
      if (e instanceof ApiError && [413, 415, 422].includes(e.status)) setFile(undefined);
      setError(e instanceof ApiError && e.status >= 400 && e.status < 500
        ? e.message : t('Tutar doğrulanamadı. Dosyanız gönderilmedi.'));
    } finally {
      inFlight.current = false;
      setBusy(undefined);
    }
  }

  function forget(id: string) {
    try {
      if (pendingApproval(storageKey) === id) sessionStorage.removeItem(storageKey);
    } catch { /* Sonuç zaten sunucuda kesinleşti. */ }
    setChecking(null);
  }

  function settled(result: DocumentStatus) {
    forget(result.approvalId);
    if (result.status === 'QUOTED') {
      setApproved(false);
      if (quote?.id === result.approvalId && result.expiresInSec > 0 && quote.until > Date.now()) {
        setQuote({ ...quote, until: Math.min(quote.until, Date.now() + result.expiresInSec * 1000) });
      } else setQuote(undefined);
      setError(t('İşlem başlamadı. Göndermek için yeniden onaylayın.'));
      return;
    }
    for (const key of AI_INVALIDATE) void client.invalidateQueries({ queryKey: [key] });
    if (result.status !== 'DONE') return edit(t('İşlem tamamlanamadı. Kredi kesilmedi.'));
    if (result.conversationId) onAnswer(result.conversationId, !quote);
    else edit(t('İşlem tamamlandı. Konuşma artık mevcut değil.'));
  }

  // Bağlantı kesilirse yalnızca aynı onayın durumunu oku. Dosyayı yeniden gönderme.
  const finish = useRef(settled);
  useLayoutEffect(() => { finish.current = settled; });
  useEffect(() => {
    if (!checking) return;
    const id = checking;
    let cancelled = false;
    let timer: number;
    let deadline = quote?.id === id ? quote.until : Date.now() + (limits?.approvalTtlSec ?? RESUME_TTL_SECONDS) * 1000;
    let quotedOnce = false;
    let running = false;
    setError('');
    function schedule() {
      const remaining = deadline - Date.now();
      if (remaining <= 0) return setError(unknown());
      timer = window.setTimeout(remaining < STATUS_INTERVAL ? () => setError(unknown()) : poll, Math.min(STATUS_INTERVAL, remaining));
    }
    async function poll() {
      try {
        const result = await readStatus(api, id);
        if (cancelled) return;
        verifyStatus(result, id, quote?.id === id ? quote.maxCredits : undefined);
        if (result.status === 'QUOTED') {
          // Dosya hâlâ sunucuya ulaşıyor olabilir. İlk boştaki onay yeni gönderime izin vermez.
          if (quotedOnce && !running) return finish.current(result);
          quotedOnce = true;
        } else if (result.status === 'RUNNING') {
          running = true;
        } else {
          return finish.current(result);
        }
        deadline = Math.min(deadline, Date.now() + result.expiresInSec * 1000);
        schedule();
      } catch (e) {
        if (cancelled) return;
        if (e instanceof ApiError && (e.status === 0 || e.status === 429 || e.status >= 500)) {
          schedule();
        } else if (e instanceof ApiError && e.status === 404) {
          try { sessionStorage.removeItem(storageKey); } catch { /* Depolama kapalı. */ }
          setChecking(null);
          edit(unknown());
        } else setError(unknown());
      }
    }
    void poll();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [checking, retry, api, quote, storageKey, limits?.approvalTtlSec]);

  async function confirm() {
    if (inFlight.current || checking || !ready || !file || !quote?.id || !approved || quote.blocked) return;
    if (Date.now() >= quote.until) return edit(expired());
    const id = quote.id;
    const pending = pendingApproval(storageKey);
    if (pending) return setChecking(pending);
    try {
      sessionStorage.setItem(storageKey, id);
    } catch { return edit(t('Onay bilgisi bu sekmede saklanamadı. Dosyanız gönderilmedi.')); }
    inFlight.current = true;
    setBusy('upload');
    setApproved(false);
    setError('');
    let refresh = false;
    try {
      const result = await sendQuestion(api, file, question, conversationId, id, quote.maxCredits);
      if (!mounted.current) return;
      verifyStatus(result, id, quote.maxCredits);
      if (result.status === 'DONE') settled(result);
      else setChecking(id);
    } catch (e) {
      if (!mounted.current) return;
      if (!(e instanceof ApiError) || !e.status || (e.status === 429 && e.code !== 'AI_USER_LIMIT') || e.code === 'AI_APPROVAL_RUNNING' ||
          (e.status >= 500 && !e.code?.startsWith('AI_PROVIDER_'))) {
        setChecking(id);
      } else {
        forget(id);
        refresh = renew.has(e.code ?? '');
        if ([413, 415, 422].includes(e.status)) setFile(undefined);
        edit(e.message);
        if (e.status === 402 || e.code === 'AI_USER_LIMIT' || e.status === 403) {
          void client.invalidateQueries({ queryKey: ['ai'] });
        }
      }
    } finally {
      inFlight.current = false;
      setBusy(undefined);
    }
    if (refresh) await check(t('Onay geçersiz oldu. Yeni tutarı kontrol edip tekrar onaylayın.'));
  }

  const canEdit = !checking && !!limits;
  const display = numberFormat();
  const title = checking || quote || !limits ? t('Kredi onayı') : questionLabel(limits);
  return (
    <Dialog open fullWidth maxWidth="xs" aria-labelledby="document-title" onClose={busy === 'upload' ? undefined : onClose}
      sx={{ '& .MuiDialog-paper': { m: 1.5, width: 'calc(100% - 24px)', maxHeight: 'calc(100% - 24px)' } }}>
      <DialogTitle id="document-title">{title}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ overflowWrap: 'anywhere' }}>
          {busy === 'upload' && <Typography role="status">{t('Belge inceleniyor…')}</Typography>}
          {checking && !error && <Typography role="status">{t('İşlemin sonucu kontrol ediliyor…')}</Typography>}
          {canEdit && limits && !quote && <>
            <Typography variant="body2" color="text.secondary">
              {t('Yalnızca sohbet yanıtı alırsınız. Fatura, stok veya cari kaydı oluşturulmaz.')}
            </Typography>
            <Stack spacing={1} sx={{ p: 1.5, bgcolor: 'action.hover', borderRadius: 2 }}>
              {file && <Typography variant="body2" fontWeight={600}><bdi>{file.name}</bdi> · {fmtBytes(file.size)}</Typography>}
              <Button variant="outlined" disabled={!!busy} startIcon={<FileIcon />} sx={{ minHeight: 44 }}
                onClick={() => picker.current?.click()}>{file ? t('Dosyayı değiştir') : t('Dosya seç')}</Button>
              <input ref={picker} type="file" hidden accept={limits.types.join(',')} disabled={!!busy} onChange={e => {
                const next = e.target.files?.[0];
                e.target.value = '';
                if (next) void choose(next);
              }} />
              <Typography variant="caption" color="text.secondary">
                {t('İzin verilen türler')} · {limits.types.map(type => type.split('/')[1].toUpperCase()).join(', ')}<br />
                {limits.types.includes('application/pdf')
                  ? t('En fazla {boyut} · PDF en fazla {sayfa} sayfa', { boyut: fmtBytes(limits.maxBytes), sayfa: limits.pdfMaxPages })
                  : t('Dosya boyutu en fazla {boyut}', { boyut: fmtBytes(limits.maxBytes) })}
                {limits.types.some(type => type.startsWith('image/')) && <><br />
                  {t('Fotoğrafın kısa kenarı en az {kenar} piksel, toplamı en fazla {toplam} piksel olmalı.',
                    { kenar: display.format(limits.imageMinSide), toplam: display.format(limits.imageMaxPixels) })}
                </>}
              </Typography>
            </Stack>
            <TextField inputRef={input} label={t('Sorunuzu yazın')} value={text} multiline minRows={2} maxRows={5} disabled={!!busy}
              onChange={e => { setText(e.target.value); setError(''); }} error={question.length > limits.questionMaxChars}
              helperText={text.length + ' / ' + limits.questionMaxChars} slotProps={{ htmlInput: { maxLength: limits.questionMaxChars } }} />
            <Typography variant="body2">{t('Ücretsiz kontrolde soru metniyle dosyanın özeti, türü ve boyutu sunucuya gider. Dosya yalnızca onayınızdan sonra gönderilir.')}</Typography>
            <Typography variant="caption" color="text.secondary">{t('Hassas bilgileri göndermeden önce gizleyin.')}</Typography>
          </>}
          {canEdit && quote && <>
            <Stack spacing={0.5} sx={{ p: 1.5, bgcolor: 'action.hover', borderRadius: 2 }}>
              {file && <Typography variant="body2" fontWeight={600}><bdi>{file.name}</bdi> · {fmtBytes(file.size)}</Typography>}
              <Typography variant="body2" dir="auto" sx={{ whiteSpace: 'pre-wrap', maxHeight: '16vh', overflow: 'auto' }}>{question}</Typography>
            </Stack>
            <Box ref={summary} role="group" aria-label={t('Kredi onayı')} tabIndex={-1} sx={{ outlineOffset: 2, fontVariantNumeric: 'tabular-nums' }}>
              <Typography variant="body2">{t('Bu işlem için en fazla')}</Typography>
              <Typography variant="h5" fontWeight={700}>{fmtCredits(quote.maxCredits)}</Typography>
              <Typography variant="body2">{t('Kullanılabilir kredi')} · {display.format(quote.available)}</Typography>
              {quote.personal !== null && <Typography variant="body2">{t('Kişisel limitten kalan kredi')} · {display.format(quote.personal)}</Typography>}
              <Typography variant="body2">{t('Model')} · <bdi>{quote.model}</bdi></Typography>
              {quote.id && !busy && <Typography variant="body2">{t('Onay için kalan süre')} · <bdi dir="ltr">
                {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
              </bdi></Typography>}
            </Box>
            {pdf && <Typography variant="caption">{t('PDF için üst sınır, izin verilen en yüksek sayfa sayısına göre hesaplanır.')}</Typography>}
            {quote.blocked ? <Alert severity="warning">{quote.blocked}</Alert> : <>
              <Typography variant="body2">{t('Dosya ve soru analiz için sağlayıcıya gönderilir. Dosya saklanmaz. Dosya adı ve sohbet mesajları geçmişte kalır.')}</Typography>
              <FormControlLabel sx={{ alignItems: 'flex-start', '& .MuiTypography-root': { pt: 1, fontSize: '0.9rem' } }}
                control={<Checkbox checked={approved} disabled={!!busy} onChange={e => setApproved(e.target.checked)} />}
                label={t('Soru metnini ve dosyayı göndermeyi, bu işlem için en fazla {tutar} harcamayı onaylıyorum.', { tutar: fmtCredits(quote.maxCredits) })} />
            </>}
          </>}
          {error && <Alert severity="warning">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions disableSpacing sx={{ p: 2, pt: 1, flexWrap: 'wrap', gap: 1, '& button': { minHeight: 44 },
        '@media (max-width: 359px)': { '& .MuiButton-contained': { width: '100%' } } }}>
        <Button onClick={onClose} disabled={busy === 'upload'}>{checking || !limits ? t('Kapat') : t('Vazgeç')}</Button>
        {checking && error && <Button onClick={() => setRetry(n => n + 1)}>{t('Sonucu tekrar kontrol et')}</Button>}
        {canEdit && quote && <Button onClick={() => { edit(); requestAnimationFrame(() => input.current?.focus()); }} disabled={!!busy}>{t('Düzenle')}</Button>}
        {canEdit && quote?.id && <Button key="send" variant="contained" onClick={() => void confirm()} disabled={!!busy || !approved || seconds <= 0}>
          {busy ? t('Belge inceleniyor…') : t('Onayla ve gönder')}
        </Button>}
        {canEdit && !quote && <Button key="check" variant="contained" onClick={() => void check()} disabled={!!busy || !ready}>
          {busy ? t('Kontrol ediliyor…') : t('Kredi tutarını göster')}
        </Button>}
      </DialogActions>
    </Dialog>
  );
}
