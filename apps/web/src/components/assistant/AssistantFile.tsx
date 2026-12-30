/**
 * Fotoğraf ya da PDF ile soru: dosyalar seçilir, en çok kaç kredi harcanacağı
 * sorulur, kişi onaylayınca gönderilir (docs/sozlesme/asistan-dosya-sorusu.md).
 * Dosya sunucuda saklanmaz; önizleme yalnız bu cihazdadır.
 */
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import FileIcon from '@mui/icons-material/InsertDriveFileOutlined';
import { Alert, Box, Button, CircularProgress, IconButton, Stack, Typography } from '@mui/material';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

import { ApiError } from '../../api/client';
import { t } from '../../i18n';
import type { AiBalance, AiEffort, AiFileQuestions, AiRun, Attachment } from '../../lib/ai';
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
interface PickedFile { file: File; mimeType: string }
interface Picked { files: PickedFile[]; /** Yeniden denenen iş ve sorusu. */ retry?: { runId: string; text: string } }
interface Choice { text: string; model: string; effort: AiEffort; conversationId: string | null; /** Düzenlenen sorunun kimliği. */ editedFrom?: string | null }

const PDF = 'application/pdf';
const TEXT = 'text/plain';

/** Metin belgeleri ve soruya eklenmiş dosya hâlleri. */
const documents = new WeakMap<File, Attachment>();
/** Metin belgesini fotoğraf ya da PDF'in yanında gidecek dosyaya çevirir. */
export function documentFile(doc: Attachment): File {
  const file = new File([doc.text], doc.name, { type: TEXT });
  documents.set(file, doc);
  return file;
}
const BY_EXTENSION: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', pdf: PDF };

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

const NAME_MAX = 120;

/** Sohbette görünecek ad: birden çok dosyada adlar sırayla yazılır, sığmayan ad ortasından kısalır. */
export function questionFileNames(names: string[]): string {
  const each = Math.floor((NAME_MAX - 2 * (names.length - 1)) / names.length);
  const all = names.join(', ');
  if (names.length < 2 || all.length <= NAME_MAX) return all.slice(0, NAME_MAX);
  return names.map((n) => (n.length <= each ? n : `${n.slice(0, each - 11)}…${n.slice(-10)}`)).join(', ');
}

/** Tutarın geçerli olduğu seçim: soru, ayarlar ve dosyalar. */
const keyOf = (c: Choice, p: Picked | null) => JSON.stringify([c, p?.retry?.runId, p?.files.map(({ file }) => [file.name, file.size, file.lastModified])]);

export function useFileQuestion({ limits, choice, onAccepted, onRefused, onDocumentsOnly }: {
  limits: AiFileQuestions | null | undefined;
  choice: Choice;
  onAccepted(run: AiRun, retried: boolean): Promise<void>;
  onRefused(e: unknown): void;
  /** Son fotoğraf ya da PDF kaldırıldı: kalan metin belgeleri kendi yoluna döner. */
  onDocumentsOnly(docs: Attachment[]): void;
}) {
  const { api } = useSession();
  const [picked, setPicked] = useState<Picked | null>(null);
  const [offer, setOffer] = useState<{ key: string; quote: FileQuote } | null>(null);
  const request = useRef<{ key: string; id: string } | null>(null);
  /** Bu sekmede sorulan dosyalar; sohbetten yeniden açılır, düzenlemede ve yeniden denemede kullanılır. */
  const [sent, setSent] = useState<Record<string, File[]>>({});
  // Aynı seçim: tutar yalnız sorulduğu soru, dosyalar, model, derinlik ve sohbet için geçerlidir.
  const now = { ...choice, text: picked?.retry?.text ?? choice.text.trim() };
  const key = keyOf(now, picked);
  const maxFiles = limits?.maxFiles ?? 1;

  const ask = useMutation({
    mutationFn: async (v: { picked: Picked; choice: Choice; key: string; atLeast?: number }) => {
      const files: { mimeType: string; size: number; pages?: number }[] = [];
      for (const { file, mimeType } of v.picked.files) {
        const pages = mimeType === PDF ? await pdfPages(file, limits!.pdfMaxPages) : undefined;
        files.push({ mimeType, size: file.size, ...(pages ? { pages } : {}) });
      }
      const quote = await api.post<FileQuote>('/ai/runs/file/quote', {
        text: v.choice.text, ...(files.length > 1 ? { files } : files[0]),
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
        add('fileName', questionFileNames(v.picked.files.map((f) => f.file.name)));
      }
      for (const { file } of v.picked.files) form.append('file', file);
      return api.upload<AiRun>(v.picked.retry ? `/ai/runs/${v.picked.retry.runId}/retry-file` : '/ai/runs/file', form);
    },
    onSuccess: async (run, v) => {
      request.current = null;
      setSent((s) => ({ ...s, [run.questionId]: v.picked.files.map((f) => f.file) }));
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
    ask.mutate({ picked: p, choice: c, key: keyOf(c, p) });
  };
  const choose = (list: File[], retry?: Picked['retry'], before: PickedFile[] = []): string | null => {
    const files = [...before];
    for (const file of list) {
      const mimeType = documents.has(file) && limits?.textTotalBytes ? TEXT : questionFileType(file, limits);
      if (!mimeType) return t('Fotoğraf ya da PDF seçin.');
      if (file.size > limits!.maxBytes) return t('Dosya en çok {boyut} olabilir.', { boyut: fmtBytes(limits!.maxBytes) });
      files.push({ file, mimeType });
    }
    if (files.length > maxFiles) return t('Bir soruya en çok {n} dosya eklenir.', { n: maxFiles });
    const pdfTotal = files.reduce((sum, f) => sum + (f.mimeType === PDF ? f.file.size : 0), 0);
    if (files.length > 1 && limits?.pdfTotalBytes && pdfTotal > limits.pdfTotalBytes) return t('PDF dosyalarının toplamı en çok {boyut} olabilir.', { boyut: fmtBytes(limits.pdfTotalBytes) });
    const textTotal = files.reduce((sum, f) => sum + (f.mimeType === TEXT ? f.file.size : 0), 0);
    if (textTotal > (limits?.textTotalBytes ?? 0)) return t('Belgeler birlikte tek soruya sığmıyor. Birini kaldırıp ayrı sorun.');
    // Sunucu metin belgelerini fotoğraf ve PDF'lerden sonra numaralar; ekranda da aynı sırada dururlar.
    files.sort((a, b) => Number(a.mimeType === TEXT) - Number(b.mimeType === TEXT));
    ask.reset();
    deliver.reset();
    setOffer(null);
    const next = { files, ...(retry ? { retry } : {}) };
    setPicked(next);
    if (retry) start(next, { ...choice, text: retry.text });
    return null;
  };
  return {
    picked, quote, busy, sending: deliver.isPending, ready: !!now.text,
    priceChanged: deliver.error instanceof ApiError && deliver.error.code === 'AI_PRICE_CHANGED',
    error: ask.error ?? (deliver.error instanceof ApiError && deliver.error.code === 'AI_PRICE_CHANGED' ? null : deliver.error),
    /** Dosya bu sekmede hâlâ duruyorsa yeniden seçtirmeye gerek yok. */
    kept: (questionId: string) => sent[questionId] ?? null,
    /** Metin belgesiyle sorulan soru: belgeler sohbetten açılabilsin. */
    remember: (questionId: string, docs: Attachment[]) => setSent((s) => ({ ...s, [questionId]: docs.map(documentFile) })),
    /** Seçime dosya eklenebilir mi. */
    canAdd: !!limits && !busy && !picked?.retry && (picked?.files.length ?? 0) < maxFiles,
    maxFiles,
    /** Seçimi bu dosyalarla değiştirir. */
    pick: (files: File[], retry?: Picked['retry']) => choose(files, retry),
    /** Seçime ekler. */
    add: (files: File[]) => choose(files, undefined, picked?.files),
    remove(index: number) {
      if (!picked || picked.retry || picked.files.length < 2) {
        this.clear();
        return;
      }
      const rest = picked.files.filter((_, i) => i !== index);
      if (rest.every((f) => f.mimeType === TEXT)) {
        this.clear();
        onDocumentsOnly(rest.map((f) => documents.get(f.file)!));
        return;
      }
      ask.reset();
      deliver.reset();
      setOffer(null);
      setPicked({ files: rest });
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

/** Sorulan dosyanın adı; dosya bu sekmede duruyorsa yeni sekmede açar. */
export function SentFiles({ files }: { files: File[] }) {
  const show = (file: File) => {
    // Metin belgesi düz metin olarak açılır; tarayıcı içindekini çalıştırmaz.
    const url = URL.createObjectURL(documents.has(file) ? new Blob(['\ufeff', file], { type: `${TEXT};charset=utf-8` }) : file);
    window.open(url, '_blank', 'noopener');
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  return (
    <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap">
      {files.map((file, i) => (
        <Button key={`${i}-${file.name}`} size="small" startIcon={<FileIcon />} sx={{ minHeight: 44, maxWidth: '100%', textAlign: 'start', overflowWrap: 'anywhere' }}
          aria-label={t('{ad} dosyasını aç', { ad: file.name })} onClick={() => show(file)}>
          {file.name}
        </Button>
      ))}
    </Stack>
  );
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

export function FileQuestionCard({ q, disabled, onAdd, onInvoice }: { q: ReturnType<typeof useFileQuestion>; disabled: boolean; onAdd?(): void; onInvoice?(file: File): void }) {
  if (!q.picked) return null;
  const { files, retry } = q.picked;
  const many = files.length > 1;
  return (
    <Box role="group" aria-label={t('Dosyayla soru')} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 2, p: 1.5, mb: 1, maxHeight: '45dvh', overflowY: 'auto' }}>
      <Stack spacing={1}>
        {files.map(({ file, mimeType }, i) => (
          <Stack key={`${i}-${file.name}-${file.size}`} direction="row" spacing={1} alignItems="center">
            <Preview file={file} mimeType={mimeType} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2" noWrap title={file.name}>{many ? `${i + 1}. ${file.name}` : file.name}</Typography>
              <Typography variant="caption" color="text.secondary">{fmtBytes(file.size)}</Typography>
            </Box>
            {/* Yeniden denemede dosyalar sorudakilerle aynı olmalı: tek tek değil, hep birlikte kaldırılır. */}
            {!(many && retry) && (
              <IconButton sx={{ minWidth: 44, minHeight: 44 }} aria-label={many ? t('{ad} dosyasını kaldır', { ad: file.name }) : t('Dosyayı kaldır')} disabled={q.sending} onClick={() => q.remove(i)}>
                <CloseIcon fontSize="small" />
              </IconButton>
            )}
          </Stack>
        ))}
        {onAdd && q.canAdd && (
          <Button size="small" startIcon={<AddIcon />} sx={{ minHeight: 44, alignSelf: 'flex-start' }} disabled={disabled} onClick={onAdd}>
            {t('Dosya ekle (en çok {n})', { n: q.maxFiles })}
          </Button>
        )}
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
          {many && retry && <Button sx={{ minHeight: 44 }} disabled={q.sending} onClick={q.clear}>{t('Vazgeç')}</Button>}
          {onInvoice && !retry && !many && <Button sx={{ minHeight: 44 }} disabled={disabled || q.busy} onClick={() => onInvoice(files[0]!.file)}>{t('Fatura taslağı çıkar')}</Button>}
        </Stack>
      </Stack>
    </Box>
  );
}
