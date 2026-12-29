/**
 * Fotoğraf ya da PDF ile soru: dosya seçilir, en çok kaç kredi harcanacağı
 * sorulur, kişi onaylayınca gönderilir (docs/sozlesme/asistan-dosya-sorusu.md).
 * Dosya sunucuda saklanmaz; önizleme yalnız bu cihazdadır.
 */
import CloseIcon from '@mui/icons-material/Close';
import FileIcon from '@mui/icons-material/InsertDriveFileOutlined';
import { Alert, Box, Button, CircularProgress, IconButton, Stack, Typography } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { t } from '../../i18n';
import type { AiBalance, AiEffort, AiFileQuestions, AiRun } from '../../lib/ai';
import { fmtCredits } from '../../lib/ai';
import { fmtBytes } from '../../lib/ackDocuments';
import { useSession } from '../../lib/session';
import { newOpId } from '../../pages/pos/posApi';
import { ErrorAlert } from '../common';

export interface FileQuote {
  maxCredits: number;
  ownKey: boolean;
  model: { key: string; label: string };
  effort: AiEffort;
  balance: AiBalance;
  me: { used: number; limit: number | null };
  blocked: 'CREDITS' | 'USER_LIMIT' | null;
  message: string | null;
}
interface Picked { file: File; mimeType: string; /** Yeniden denenen iş ve sorusu. */ retry?: { runId: string; text: string } }
interface Choice { text: string; model: string; effort: AiEffort; conversationId: string | null; /** Düzenlenen sorunun kimliği. */ editedFrom?: string | null }

const BY_EXTENSION: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: 'application/pdf' };

/** Dosya bu hesapta soruyla gönderilebiliyorsa türü, değilse null. */
export function questionFileType(f: { name: string; type?: string }, limits: AiFileQuestions | null | undefined): string | null {
  const type = f.type || BY_EXTENSION[f.name.split('.').pop()!.toLowerCase()] || '';
  return limits?.types.includes(type) ? type : null;
}

/** PDF'in sayfa sayısı; okunamazsa undefined (sunucu en yüksek sayfa sayısını varsayar, kesin sayımı kendi yapar). */
async function pdfPages(file: File, max: number): Promise<number | undefined> {
  try {
    const data = await new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(file);
    });
    const n = new TextDecoder('latin1').decode(data).match(/\/Type\s*\/Page(?![a-z])/gi)?.length ?? 0;
    return n >= 1 && n <= max ? n : undefined;
  } catch {
    return undefined;
  }
}

export function useFileQuestion({ limits, choice, onAccepted, onRefused }: {
  limits: AiFileQuestions | null | undefined;
  choice: Choice;
  onAccepted(run: AiRun, retried: boolean): Promise<void>;
  onRefused(e: unknown): void;
}) {
  const { api } = useSession();
  const [picked, setPicked] = useState<Picked | null>(null);
  const [offer, setOffer] = useState<{ key: string; quote: FileQuote } | null>(null);
  const request = useRef<{ key: string; id: string } | null>(null);
  const sent = useRef<{ questionId: string; file: File; mimeType: string } | null>(null);
  // Aynı seçim: tutar yalnız sorulduğu soru, model, derinlik ve sohbet için geçerlidir.
  const now = { ...choice, text: picked?.retry?.text ?? choice.text.trim() };
  const key = JSON.stringify([now, picked?.retry?.runId]);

  const ask = useMutation({
    mutationFn: async (v: { picked: Picked; choice: Choice; key: string; atLeast?: number }) => {
      const pages = v.picked.mimeType === 'application/pdf' ? await pdfPages(v.picked.file, limits!.pdfMaxPages) : undefined;
      const quote = await api.post<FileQuote>('/ai/runs/file/quote', {
        text: v.choice.text, mimeType: v.picked.mimeType, size: v.picked.file.size, ...(pages ? { pages } : {}),
        ...(v.choice.conversationId ? { conversationId: v.choice.conversationId } : {}), model: v.choice.model, effort: v.choice.effort,
      });
      return { ...quote, maxCredits: Math.max(quote.maxCredits, v.atLeast ?? 0) };
    },
    onSuccess: (quote, v) => setOffer({ key: v.key, quote }),
  });
  const deliver = useMutation({
    mutationFn: (v: { picked: Picked; choice: Choice; key: string; approved: number }) => {
      const id = `${v.key}:${v.approved}`;
      if (request.current?.key !== id) request.current = { key: id, id: newOpId() };
      const form = new FormData();
      const add = (name: string, value: string | null) => value && form.append(name, value);
      add('requestId', request.current.id);
      add('approvedCredits', String(v.approved));
      add('model', v.choice.model);
      add('effort', v.choice.effort);
      if (!v.picked.retry) {
        add('text', v.choice.text);
        add('conversationId', v.choice.conversationId);
        add('editedFrom', v.choice.editedFrom ?? null);
        add('fileName', v.picked.file.name.slice(0, 120));
      }
      form.append('file', v.picked.file);
      return api.upload<AiRun>(v.picked.retry ? `/ai/runs/${v.picked.retry.runId}/retry-file` : '/ai/runs/file', form);
    },
    onSuccess: async (run, v) => {
      request.current = null;
      sent.current = { questionId: run.questionId, file: v.picked.file, mimeType: v.picked.mimeType };
      setPicked(null);
      setOffer(null);
      await onAccepted(run, !!v.picked.retry);
    },
    onError: (e, v) => {
      if (e instanceof ApiError && e.status >= 400 && e.status < 500) request.current = null;
      if (e instanceof ApiError && e.code === 'AI_PRICE_CHANGED') {
        setOffer(null);
        const max = Number((e.details as { maxCredits?: number } | undefined)?.maxCredits);
        ask.mutate({ ...v, atLeast: max || 0 });
      } else onRefused(e);
    },
  });

  const quote = offer?.key === key ? offer.quote : null;
  const busy = ask.isPending || deliver.isPending;
  const start = (p: Picked, c: Choice) => {
    deliver.reset();
    ask.mutate({ picked: p, choice: c, key: JSON.stringify([c, p.retry?.runId]) });
  };
  return {
    picked, quote, busy, sending: deliver.isPending, ready: !!now.text,
    priceChanged: deliver.error instanceof ApiError && deliver.error.code === 'AI_PRICE_CHANGED',
    error: ask.error ?? (deliver.error instanceof ApiError && deliver.error.code === 'AI_PRICE_CHANGED' ? null : deliver.error),
    /** Dosya bu sekmede hâlâ duruyorsa yeniden seçtirmeye gerek yok. */
    kept: (questionId: string) => (sent.current?.questionId === questionId ? sent.current.file : null),
    pick(file: File, retry?: Picked['retry']): string | null {
      const mimeType = questionFileType(file, limits);
      if (!mimeType) return t('Fotoğraf ya da PDF seçin.');
      if (file.size > limits!.maxBytes) return t('Dosya en çok {boyut} olabilir.', { boyut: fmtBytes(limits!.maxBytes) });
      ask.reset();
      deliver.reset();
      setOffer(null);
      const next = { file, mimeType, ...(retry ? { retry } : {}) };
      setPicked(next);
      if (retry) start(next, { ...choice, text: retry.text });
      return null;
    },
    clear() {
      setPicked(null);
      setOffer(null);
      ask.reset();
      deliver.reset();
    },
    askPrice: () => { if (picked && now.text && !busy && !quote) start(picked, now); },
    send: () => { if (picked && quote && !quote.blocked && !busy) deliver.mutate({ picked, choice: now, key, approved: quote.maxCredits }); },
  };
}

function Preview({ file, mimeType }: { file: File; mimeType: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!mimeType.startsWith('image/') || typeof URL.createObjectURL !== 'function') return;
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => { setUrl(null); URL.revokeObjectURL(next); };
  }, [file, mimeType]);
  return url
    ? <Box component="img" src={url} alt="" sx={{ width: 56, height: 56, objectFit: 'cover', border: '1px solid', borderColor: 'divider', borderRadius: 1, flexShrink: 0 }} />
    : <FileIcon color="action" sx={{ flexShrink: 0 }} />;
}

export function FileQuestionCard({ q, disabled, onInvoice }: { q: ReturnType<typeof useFileQuestion>; disabled: boolean; onInvoice?(file: File): void }) {
  if (!q.picked) return null;
  const { file, mimeType, retry } = q.picked;
  return (
    <Box role="group" aria-label={t('Dosyayla soru')} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5, mb: 1, maxHeight: '45dvh', overflowY: 'auto' }}>
      <Stack spacing={1}>
        <Stack direction="row" spacing={1} alignItems="center">
          <Preview file={file} mimeType={mimeType} />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography variant="body2" noWrap title={file.name}>{file.name}</Typography>
            <Typography variant="caption" color="text.secondary">{fmtBytes(file.size)}</Typography>
          </Box>
          <IconButton aria-label={t('Dosyayı kaldır')} disabled={q.sending} onClick={q.clear}><CloseIcon fontSize="small" /></IconButton>
        </Stack>
        {retry && <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{retry.text}</Typography>}
        {q.quote ? (
          <Box role="status">
            {q.priceChanged && <Typography variant="body2">{t('Tutar değişti; yeniden onaylayın.')}</Typography>}
            {q.quote.blocked
              ? <Alert severity="warning">{q.quote.message ?? t('Krediniz bu soruya yetmiyor.')}</Alert>
              : q.quote.ownKey
                ? <Typography variant="body2">{t('Kendi anahtarınız kullanılır; ücreti sağlayıcınız alır.')}</Typography>
                : (
                  <>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('Bu soru en çok {kredi} harcar.', { kredi: fmtCredits(q.quote.maxCredits) })}</Typography>
                    <Typography variant="caption" color="text.secondary">{t('Çoğu yanıt daha az harcar. Kalan: {kredi}', { kredi: fmtCredits(q.quote.balance.balance) })}</Typography>
                  </>
                )}
          </Box>
        ) : (
          <Typography variant="caption" color="text.secondary">
            {q.ready ? t('Göndermeden önce en çok kaç kredi harcanacağını görürsünüz.') : t('Dosyayla ilgili sorunuzu aşağıya yazın.')}
          </Typography>
        )}
        <ErrorAlert error={q.error} />
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
          {q.quote && !q.quote.blocked
            ? <Button variant="contained" sx={{ minHeight: 44 }} disabled={disabled || q.busy} startIcon={q.sending ? <CircularProgress size={16} color="inherit" /> : undefined} onClick={q.send}>{t('Onayla ve gönder')}</Button>
            : !q.quote && q.ready && <Button variant="outlined" sx={{ minHeight: 44 }} disabled={disabled || q.busy} onClick={q.askPrice}>{q.busy ? t('Hesaplanıyor…') : t('Tutarı göster')}</Button>}
          {onInvoice && !retry && <Button sx={{ minHeight: 44 }} disabled={disabled || q.busy} onClick={() => onInvoice(file)}>{t('Fatura taslağı çıkar')}</Button>}
        </Stack>
      </Stack>
    </Box>
  );
}
