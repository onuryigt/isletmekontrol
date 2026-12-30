/**
 * POS-1b ürün kartı ekleri: görsel, ek barkodlar ve iç barkod üretimi, diğer
 * dillerde ad, ileri tarihli fiyat ve fiyat geçmişi.
 */
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  IconButton,
  InputAdornment,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type MutableRefObject, useEffect, useId, useMemo, useRef, useState } from 'react';

import { ApiError } from '../../../api/client';
import { ErrorAlert, Loading } from '../../../components/common';
import { useDs } from '../../../design/ds';
import { financeQs, kurusOf } from '../../../lib/finance';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import type { MenuAdmin, MenuCategory, PriceChange, ScheduledPrice } from '../../../lib/pos';
import { ALLERGENS, allergenName } from '../../../lib/allergens';
import { categoryPath, inheritedCourseNo } from '../../../lib/menuTree';
import { fitWithin, IMAGE_TYPES, LANG_LABEL, LANGS, type Lang, localToIso, MAX_IMAGE_BYTES, nextHourLocal } from '../../../lib/posCatalog';
import { POS_MENU_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { imageSrc } from '../../pos/CatalogPane';
import { numberFormat, t as translate } from '../../../i18n';

// ---- Görsel ----

/**
 * Seçilen görseli tarayıcıda küçültür: en uzun kenar 800 px, WebP (tarayıcı
 * desteklemezse JPEG). Tarayıcı resmi açamazsa dosya olduğu gibi döner.
 */
export async function prepareImage(file: File): Promise<Blob> {
  try {
    if (typeof createImageBitmap !== 'function') return file;
    const bitmap = await createImageBitmap(file);
    const { width, height } = fitWithin(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();
    const toBlob = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));
    let blob = await toBlob('image/webp');
    if (!blob || blob.type !== 'image/webp') blob = await toBlob('image/jpeg');
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

const sizeText = (bytes: number) => `${numberFormat({ maximumFractionDigits: 1 }).format(bytes / 1024 / 1024)} MB`;

/**
 * Ürün görseli. Kayıtlı üründe seçilen görsel hemen yüklenir; yeni üründe
 * bekletilir (`onPending`) ve ürün kaydedilince yüklenir.
 */
export function ItemImageField({
  itemId,
  imageUrl,
  onPending,
  endpoint,
  label = translate('Görsel'),
  noun = translate('Ürün'),
  resultKey = 'imageUrl',
  invalidate = POS_MENU_INVALIDATE,
  compact,
}: {
  itemId: string | null;
  imageUrl: string | null;
  onPending?(blob: Blob | null): void;
  /** D1b: yükleme adresi (varsayılan ürün görseli; kategori görselinde `/pos/menu/categories/:id/image`). */
  endpoint?: string;
  label?: string;
  noun?: string;
  /** menu2: yanıttaki görsel alanı (kiosk görselinde `kioskImageUrl`). */
  resultKey?: 'imageUrl' | 'kioskImageUrl';
  invalidate?: typeof POS_MENU_INVALIDATE;
  /** Liste satırında: küçük kutu, biçim notu yok. */
  compact?: boolean;
}) {
  const path = endpoint ?? `/pos/menu/items/${itemId}/image`;
  const ds = useDs();
  const inputRef = useRef<HTMLInputElement>(null);
  const labelId = useId();
  const [current, setCurrent] = useState<string | null>(imageUrl);
  const [pending, setPending] = useState<Blob | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const upload = useAccountMutation(async (api, blob: Blob) => {
    const form = new FormData();
    const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg';
    form.append('file', blob, `urun.${ext}`);
    return api.upload<Partial<Record<'imageUrl' | 'kioskImageUrl', string | null>>>(path, form);
  }, invalidate);
  const remove = useAccountMutation((api) => api.delete<{ imageUrl: null }>(path), invalidate);
  const previewUrl = useMemo(() => (pending && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(pending) : null), [pending]);
  useEffect(() => () => void (previewUrl && URL.revokeObjectURL?.(previewUrl)), [previewUrl]);
  const shown = previewUrl ?? (current ? imageSrc(current) : null);

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    if (!IMAGE_TYPES.includes(file.type)) return setProblem(translate('Görsel JPEG, PNG ya da WebP olmalı.'));
    setBusy(true);
    const blob = await prepareImage(file);
    setBusy(false);
    if (blob.size > MAX_IMAGE_BYTES) return setProblem(translate('Görsel {sizeText}; en çok 2 MB olabilir. Daha küçük bir görsel seçin.', { sizeText: sizeText(blob.size) }));
    if (itemId) {
      upload.mutate(blob, { onSuccess: (r) => setCurrent(r[resultKey] ?? null) });
    } else {
      setPending(blob);
      onPending?.(blob);
    }
  };
  const clear = () => {
    setProblem(null);
    if (pending) {
      setPending(null);
      onPending?.(null);
    } else if (itemId && current) remove.mutate(undefined, { onSuccess: () => setCurrent(null) });
  };
  const working = busy || upload.isPending || remove.isPending;

  return (
    <Box role="group" aria-labelledby={labelId}>
      <Typography id={labelId} sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', mb: 0.75 }}>
        {label}
      </Typography>
      <Stack direction="row" spacing={1.5} alignItems="center">
        <Box sx={{ width: compact ? 56 : 96, height: compact ? 44 : 72, borderRadius: 2, border: `1px solid ${ds.line2}`, bgcolor: ds.surface2, overflow: 'hidden', display: 'grid', placeItems: 'center', flex: 'none' }}>
          {shown ? <Box component="img" src={shown} alt={translate('{noun} görseli ön izlemesi', { noun })} sx={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <ImageOutlinedIcon sx={{ color: ds.ink3 }} aria-hidden />}
        </Box>
        <Stack spacing={0.5} alignItems="flex-start">
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Button variant="outlined" size="small" onClick={() => inputRef.current?.click()} disabled={working} sx={{ minHeight: 44 }}>
              {shown ? translate('Görseli değiştir') : translate('Görsel seç')}
            </Button>
            {shown && (
              <Button size="small" color="error" onClick={clear} disabled={working} sx={{ minHeight: 44 }}>
                {translate('Görseli kaldır')}
              </Button>
            )}
          </Stack>
          {!compact && <Typography variant="caption" color="text.secondary">
            {translate('JPEG, PNG ya da WebP; en çok 2 MB. Yüklemeden önce 800 piksele küçültülür.')}{!itemId && pending ? translate(' {noun} kaydedilince yüklenir.', { noun }) : ''}
          </Typography>}
        </Stack>
      </Stack>
      <input
        ref={inputRef}
        type="file"
        accept={IMAGE_TYPES.join(',')}
        hidden
        aria-label={compact || resultKey === 'kioskImageUrl' ? translate('{etiket} dosyası', { etiket: label }) : translate('Görsel dosyası')}
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <Box aria-live="polite">
        {working && (
          <Typography variant="body2" role="status" sx={{ mt: 0.5 }}>
            {translate('Görsel hazırlanıyor…')}
          </Typography>
        )}
        {problem && (
          <Alert severity="warning" sx={{ mt: 1 }}>
            {problem}
          </Alert>
        )}
      </Box>
      <ErrorAlert error={upload.error ?? remove.error} />
    </Box>
  );
}

// ---- Barkodlar ----

/** En çok ek barkod (sunucu sınırı). */
const MAX_BARCODES = 20;

/**
 * Asıl barkod ve ek barkodlar. "İç barkod üret" (Ctrl+B) mağaza içi EAN-13
 * alır: asıl barkod boşsa oraya, doluysa ek barkod olarak. Barkod başka
 * üründe kullanılıyorsa (409 BARCODE_TAKEN) mesaj alanın altında görünür.
 */
export function BarcodesField({
  businessId,
  main,
  onMain,
  extras,
  onExtras,
  taken,
  generateRef,
}: {
  businessId: string;
  main: string;
  onMain(v: string): void;
  extras: string[];
  onExtras(v: string[]): void;
  /** Sunucunun BARCODE_TAKEN mesajı. */
  taken?: string | null;
  /** Pencerenin Ctrl+B kısayolu bu işlevi çağırır. */
  generateRef?: MutableRefObject<(() => void) | null>;
}) {
  const takenId = useId();
  const [note, setNote] = useState<string | null>(null);
  const gen = useAccountMutation((api, format: 'S10' | undefined) => api.post<{ barcode: string }>(`/pos/menu/barcodes/generate${financeQs({ businessId, format })}`, {}), []);
  const generate = (format?: 'S10') => {
    if (gen.isPending) return;
    gen.mutate(format, {
      onSuccess: ({ barcode }) => {
        if (!main.trim()) {
          onMain(barcode);
          setNote(translate('İç barkod üretildi: {barcode}', { barcode }));
        } else if (extras.some(b => !b.trim())) {
          const empty = extras.findIndex(b => !b.trim());
          onExtras(extras.map((b, i) => i === empty ? barcode : b));
          setNote(translate('Ek barkod olarak eklendi: {barkod}', { barkod: barcode }));
        } else if (extras.length < MAX_BARCODES) {
          onExtras([...extras, barcode]);
          setNote(translate('Ek barkod olarak eklendi: {barkod}', { barkod: barcode }));
        } else setNote(translate('En çok {MAX_BARCODES} ek barkod olabilir.', { MAX_BARCODES }));
      },
    });
  };
  if (generateRef) generateRef.current = generate;
  const dupes = (v: string, i: number) => !!v.trim() && (v.trim() === main.trim() || extras.some((x, j) => j !== i && x.trim() === v.trim()));
  return (
    <Box role="group" aria-label={translate('Barkodlar')}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'flex-start' }}>
        <TextField
          label={translate('Barkod')}
          value={main}
          onChange={(e) => onMain(e.target.value)}
          helperText={translate('Okutunca adisyona eklenir.')}
          error={!!taken}
          slotProps={{ htmlInput: { maxLength: 40, 'aria-describedby': taken ? takenId : undefined } }}
          fullWidth
        />
        <Button variant="outlined" onClick={() => generate()} disabled={gen.isPending} aria-keyshortcuts="Control+B" sx={{ minHeight: 56, flex: 'none' }}>
          {translate('İç barkod üret')}
          <Box component="kbd" aria-hidden sx={{ ml: 1, fontSize: 11, opacity: 0.7 }}>
            {translate('Ctrl+B')}
          </Box>
        </Button>
        <Button variant="outlined" disabled={gen.isPending} onClick={() => generate('S10')} sx={{ minHeight: 56, flex: 'none' }}>
          {translate('S barkodu üret')}
        </Button>
      </Stack>
      {extras.length > 0 && (
        <Stack spacing={1} sx={{ mt: 1.5 }} component="ul" aria-label={translate('Ek barkodlar')} style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {extras.map((b, i) => (
            <Stack key={i} component="li" direction="row" spacing={1} alignItems="flex-start">
              <TextField
                size="small"
                label={translate('Ek barkod {sira}', { sira: i + 1 })}
                value={b}
                onChange={(e) => onExtras(extras.map((x, j) => (j === i ? e.target.value : x)))}
                error={dupes(b, i)}
                helperText={dupes(b, i) ? translate('Bu barkod üründe zaten var.') : undefined}
                slotProps={{ htmlInput: { maxLength: 40 } }}
                fullWidth
              />
              <IconButton aria-label={translate('Ek barkod {sira} sil', { sira: i + 1 })} onClick={() => onExtras(extras.filter((_, j) => j !== i))} sx={{ width: 44, height: 44 }}>
                <DeleteOutlineIcon />
              </IconButton>
            </Stack>
          ))}
        </Stack>
      )}
      <Button size="small" startIcon={<AddIcon />} onClick={() => onExtras([...extras, ''])} disabled={extras.length >= MAX_BARCODES} sx={{ mt: 1, minHeight: 44 }}>
        {translate('Ek barkod ekle')}
      </Button>
      <Box aria-live="polite">
        {taken && (
          <Typography id={takenId} role="alert" variant="body2" sx={{ color: 'error.main', mt: 0.5 }}>
            {taken}
          </Typography>
        )}
        {note && !taken && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {note}
          </Typography>
        )}
      </Box>
      <ErrorAlert error={gen.error} />
    </Box>
  );
}

/** Kaydetme hatası barkod çakışmasıysa mesajı. */
export const barcodeTaken = (err: unknown) => (err instanceof ApiError && err.code === 'BARCODE_TAKEN' ? err.message : null);

// ---- Diller ----

/**
 * Diğer dillerdeki adlar (POS-1b; POS-2b'de seçim grubu, seçenek ve menü
 * bölümünde de). `label` verilirse başlığın erişilebilir adı "<label>: diğer
 * diller" olur (aynı pencerede birden çok alan varken ayırt etmek için).
 */
export function I18nFields({
  value,
  onChange,
  idPrefix,
  label,
  maxLength = 120,
  compact,
  summary = translate('Diğer diller'),
  fieldNoun = translate('ad'),
}: {
  value: Partial<Record<Lang, string>>;
  onChange(v: Partial<Record<Lang, string>>): void;
  idPrefix: string;
  label?: string;
  maxLength?: number;
  /** Satır içinde (seçenek satırı): ince başlık, açıklamasız. */
  compact?: boolean;
  /** menu2: başlık metni ve alan adı (açıklamada "Açıklama (diğer diller)" / "açıklama"). */
  summary?: string;
  fieldNoun?: string;
}) {
  const filled = LANGS.filter((l) => (value[l] ?? '').trim()).length;
  const count = filled ? ` (${filled})` : '';
  return (
    <Accordion disableGutters variant="outlined" sx={{ borderRadius: 2, '&:before': { display: 'none' } }}>
      <AccordionSummary
        expandIcon={<ExpandMoreIcon />}
        aria-controls={`${idPrefix}-langs`}
        id={`${idPrefix}-langs-h`}
        aria-label={label ? translate('{alan}: diğer diller{sayi}', { alan: label, sayi: count }) : undefined}
        sx={{ minHeight: compact ? 40 : 48, '& .MuiAccordionSummary-content': compact ? { my: 0.5 } : {} }}
      >
        <Typography variant={compact ? 'body2' : 'body1'}>{summary}{count}</Typography>
      </AccordionSummary>
      <AccordionDetails id={`${idPrefix}-langs`}>
        {!compact && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
            {translate('Menü ve fiş ileride bu dillerde gösterilebilir. Boş bırakılan dilde Türkçe ad kullanılır.')}
          </Typography>
        )}
        <Stack spacing={1.5}>
          {LANGS.map((l) => (
            <TextField key={l} size="small" label={`${translate(LANG_LABEL[l])} ${fieldNoun}`} value={value[l] ?? ''} onChange={(e) => onChange({ ...value, [l]: e.target.value })} multiline={maxLength > 120} slotProps={{ htmlInput: { maxLength, lang: l, dir: 'auto' } }} />
          ))}
        </Stack>
      </AccordionDetails>
    </Accordion>
  );
}

// ---- İleri tarihli fiyat ----

export function ScheduledPrices({ menu, itemId, scheduled, canEditDefault }: { menu: MenuAdmin; itemId: string; scheduled: ScheduledPrice[]; canEditDefault: boolean }) {
  const editable = menu.branches.filter((b) => b.editable);
  const [when, setWhen] = useState(() => nextHourLocal());
  const [price, setPrice] = useState('');
  const [branchId, setBranchId] = useState(canEditDefault ? '' : (editable[0]?.id ?? ''));
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const create = useAccountMutation((api, body: object) => api.post(`/pos/menu/items/${itemId}/scheduled-prices`, body), POS_MENU_INVALIDATE);
  const cancel = useAccountMutation((api, id: string) => api.delete(`/pos/menu/scheduled-prices/${id}`), POS_MENU_INVALIDATE);
  const branchName = (id: string | null) => (id ? (menu.branches.find((b) => b.id === id)?.name ?? translate('Şube')) : translate('Bütün şubeler'));
  const sorted = [...scheduled].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  const submit = () => {
    setDone(null);
    const k = kurusOf(price);
    const iso = localToIso(when);
    if (!iso) return setProblem(translate('Başlangıç tarihini ve saatini seçin.'));
    if (new Date(iso).getTime() <= Date.now()) return setProblem(translate('Başlangıç ileri bir tarih olmalı.'));
    if (k === null) return setProblem(translate('Yeni fiyatı TL olarak yazın (ör. 95 ya da 95,50).'));
    setProblem(null);
    create.mutate(
      { price: k, effectiveFrom: iso, branchId: branchId || null, reason: reason.trim() || null },
      {
        onSuccess: () => {
          setDone(translate('{tarih} itibarıyla {fiyat} planlandı.', { tarih: fmtDateTime(iso), fiyat: fmtMoney(k) }));
          setPrice('');
          setReason('');
        },
      },
    );
  };
  if (!canEditDefault && editable.length === 0) return null;
  return (
    <Box role="group" aria-labelledby="pos-sched-title">
      <Typography id="pos-sched-title" fontWeight={600} sx={{ mb: 0.5 }}>
        {translate('İleri tarihli fiyat')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        {translate('Fiyat seçilen anda kendiliğinden geçer ve fiyat değişikliği raporuna o tarihle yazılır.')}
      </Typography>
      {sorted.length > 0 ? (
        <List dense disablePadding aria-label={translate('Bekleyen fiyatlar')} sx={{ mb: 1.5 }}>
          {sorted.map((s) => (
            <ListItem
              key={s.id}
              disableGutters
              secondaryAction={
                <Button size="small" color="error" disabled={cancel.isPending} onClick={() => cancel.mutate(s.id)} aria-label={translate('{tarih} fiyatını iptal et', { tarih: fmtDateTime(s.effectiveFrom) })} sx={{ minHeight: 44 }}>
                  {translate('İptal et')}
                </Button>
              }
              sx={{ pr: 12 }}
            >
              <ListItemText
                primary={`${fmtDateTime(s.effectiveFrom)} · ${fmtMoney(s.price)} · ${branchName(s.branchId)}`}
                secondary={[s.reason, s.createdByName && translate('Planlayan: {createdByName}', { createdByName: s.createdByName })].filter(Boolean).join(' · ') || undefined}
              />
            </ListItem>
          ))}
        </List>
      ) : (
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {translate('Bekleyen ileri tarihli fiyat yok.')}
        </Typography>
      )}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'flex-start' }} flexWrap="wrap" useFlexGap>
        <TextField size="small" type="datetime-local" label={translate('Başlangıç')} value={when} onChange={(e) => setWhen(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField
          size="small"
          label={translate('Yeni fiyat')}
          value={price}
          onChange={(e) => setPrice(e.target.value)}
          slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 }, input: { endAdornment: <InputAdornment position="end">{translate('TL')}</InputAdornment> } }}
          sx={{ maxWidth: { sm: 150 } }}
        />
        <TextField select size="small" label={translate('Geçerli olduğu yer')} value={branchId} onChange={(e) => setBranchId(e.target.value)} sx={{ minWidth: 180 }}>
          {canEditDefault && <MenuItem value="">{translate('Bütün şubeler (varsayılan fiyat)')}</MenuItem>}
          {editable.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {b.name}
            </MenuItem>
          ))}
        </TextField>
        <TextField size="small" label={translate('Neden')} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={translate('Örn. yeni sezon')} slotProps={{ htmlInput: { maxLength: 200 } }} sx={{ flex: 1, minWidth: 160 }} />
        <Button variant="outlined" onClick={submit} disabled={create.isPending} sx={{ minHeight: 40 }}>
          {translate('Fiyatı planla')}
        </Button>
      </Stack>
      <Box aria-live="polite">
        {problem && (
          <Alert severity="error" sx={{ mt: 1 }}>
            {problem}
          </Alert>
        )}
        {done && (
          <Typography variant="body2" role="status" sx={{ mt: 1, color: 'success.main' }}>
            {done}
          </Typography>
        )}
      </Box>
      <ErrorAlert error={create.error ?? cancel.error} />
    </Box>
  );
}

// ---- Fiyat geçmişi ----

export function PriceHistory({ itemId }: { itemId: string }) {
  const { api, accountId } = useSession();
  const [open, setOpen] = useState(false);
  const q = useQuery({
    queryKey: ['pos-price-history', accountId, itemId],
    queryFn: () => api.get<{ changes: PriceChange[] }>(`/pos/menu/items/${itemId}/price-history`),
    enabled: open && !!accountId,
  });
  const changes = q.data?.changes ?? [];
  return (
    <Accordion disableGutters variant="outlined" expanded={open} onChange={(_, v) => setOpen(v)} sx={{ borderRadius: 2, '&:before': { display: 'none' } }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />} aria-controls="pos-history" id="pos-history-h" sx={{ minHeight: 48 }}>
        <Typography>{translate('Fiyat geçmişi')}</Typography>
      </AccordionSummary>
      <AccordionDetails id="pos-history">
        {q.isPending ? (
          <Loading rows={2} label={translate('Fiyat geçmişi yükleniyor')} />
        ) : q.isError ? (
          <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
        ) : changes.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            {translate('Bu ürünün fiyatı henüz değişmedi.')}
          </Typography>
        ) : (
          <List dense disablePadding aria-label={translate('Fiyat değişiklikleri')}>
            {changes.map((c) => (
              <ListItem key={c.id} disableGutters divider>
                <ListItemText
                  primary={`${c.oldPrice !== null ? fmtMoney(c.oldPrice) : '—'} → ${c.newPrice !== null ? fmtMoney(c.newPrice) : translate('varsayılan')} · ${c.branchId ? (c.branchName ?? translate('Şube')) : translate('Varsayılan fiyat')}`}
                  secondary={[fmtDateTime(c.changedAt), c.changedByName, c.reason].filter(Boolean).join(' · ')}
                />
              </ListItem>
            ))}
          </List>
        )}
      </AccordionDetails>
    </Accordion>
  );
}

// ---- menu2: servis sırası, alerjen, görünürlük ----

/** Varsayılan servis sırası (marş) seçimi: boş ya da 1–9. */
export function CourseField({
  value,
  onChange,
  inherited,
  inheritedFrom,
  noun = translate('ürün'),
}: {
  value: number | null;
  onChange(v: number | null): void;
  /** Boş bırakılırsa geçerli olacak sıra (kategoriden/üst kategoriden). */
  inherited: number | null;
  /** Mirasın geldiği kategori yolu. */
  inheritedFrom?: string | null;
  noun?: string;
}) {
  const id = useId();
  const help =
    value != null
      ? translate('Bu {noun} adisyonda {servis}. serviste (marş) mutfağa gider.', { noun, servis: value })
      : inherited != null
        ? (inheritedFrom ? translate('Boş: "{kategori}" kategorisinden {servis}. servis geçerli (üst kategoriler dahil).', { kategori: inheritedFrom, servis: inherited }) : translate('Boş: kategoriden {servis}. servis geçerli (üst kategoriler dahil).', { servis: inherited }))
        : translate('Boş: servis sırası yok; kategoride ya da üst kategoride seçilirse o geçer.');
  return (
    <TextField
      select
      label={translate('Varsayılan servis sırası (marş)')}
      value={value == null ? '' : String(value)}
      onChange={(e) => onChange(e.target.value === '' ? null : Number(e.target.value))}
      helperText={help}
      slotProps={{ formHelperText: { id: `${id}-help` }, select: { inputProps: { 'aria-describedby': `${id}-help` } } }}
    >
      <MenuItem value="">{inherited != null ? translate('Boş (miras: {servis}. servis)', { servis: inherited }) : translate('Boş')}</MenuItem>
      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
        <MenuItem key={n} value={String(n)}>
          {translate('{servis}. servis', { servis: n })}
        </MenuItem>
      ))}
    </TextField>
  );
}

/** Ürünün kategorisinden (üst kategoriler dahil) miras alacağı servis sırası ve kaynağı. */
export function courseInheritance(categories: Pick<MenuCategory, 'id' | 'parentId' | 'name' | 'courseNo'>[], categoryId: string | null | undefined) {
  const value = inheritedCourseNo(categories, categoryId);
  if (value == null || !categoryId) return { value: null, from: null };
  let cur = categories.find((c) => c.id === categoryId);
  const seen = new Set<string>();
  while (cur && cur.courseNo == null && cur.parentId && !seen.has(cur.id)) {
    seen.add(cur.id);
    cur = categories.find((c) => c.id === cur!.parentId);
  }
  return { value, from: cur ? categoryPath(categories, cur.id) : null };
}

/** AB 14 alerjen çoklu seçimi (onay kutuları; dar ekranda tek sütun). */
export function AllergenField({ value, onChange }: { value: string[]; onChange(v: string[]): void }) {
  const id = useId();
  const set = new Set(value);
  const toggle = (code: string) => onChange(ALLERGENS.map((a) => a.code).filter((c) => (c === code ? !set.has(c) : set.has(c))));
  return (
    <Box component="fieldset" sx={{ border: 0, p: 0, m: 0, minWidth: 0 }} aria-describedby={`${id}-hint`}>
      <Typography component="legend" sx={{ fontSize: 12, fontWeight: 500, color: 'text.secondary', mb: 0.5 }}>
        {value.length ? translate('Alerjenler ({adet})', { adet: value.length }) : translate('Alerjenler')}
      </Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, columnGap: 1 }}>
        {ALLERGENS.map((a) => (
          <Box component="label" key={a.code} sx={{ display: 'flex', alignItems: 'center', gap: 1, minHeight: 40, cursor: 'pointer', fontSize: 14 }}>
            <input type="checkbox" checked={set.has(a.code)} onChange={() => toggle(a.code)} style={{ width: 18, height: 18 }} />
            {a.name}
          </Box>
        ))}
      </Box>
      <Typography id={`${id}-hint`} variant="caption" color="text.secondary">
        {translate('AB\'nin 14 alerjen listesi; QR menüde ve kioskta ürünün yanında gösterilir.')}
      </Typography>
    </Box>
  );
}

/** Alerjen kodlarını Türkçe adlarla yazar ("Süt (laktoz dahil), Yumurta"). */
export const allergenText = (codes: readonly string[] | undefined) => (codes ?? []).map(allergenName).join(', ');

/** Kategori satırında QR/kiosk görünürlük rozetleri (yalnız gizliyse görünür). */
export function VisibilityBadges({ category }: { category: Pick<MenuCategory, 'showOnQr' | 'showOnKiosk'> & Partial<Pick<MenuCategory, 'showOnApp' | 'visibleFrom' | 'visibleTo'>> }) {
  const ds = useDs();
  const tags = [
    category.showOnQr === false ? translate('QR gizli') : null,
    category.showOnKiosk === false ? translate('Kiosk gizli') : null,
    category.showOnApp === false ? translate('Uygulama gizli') : null,
    // M10: QR/kiosk görünme saatleri.
    category.visibleFrom && category.visibleTo ? `QR ${category.visibleFrom}–${category.visibleTo}` : null,
  ].filter(Boolean) as string[];
  if (!tags.length) return null;
  return (
    <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" aria-hidden sx={{ mb: 0.5 }}>
      {tags.map((t) => (
        <Box key={t} component="span" sx={{ fontSize: 11, px: 0.75, py: 0.25, borderRadius: 1, bgcolor: ds.surface2, color: ds.ink2, border: `1px solid ${ds.line2}`, lineHeight: 1.3 }}>
          {t}
        </Box>
      ))}
    </Stack>
  );
}
