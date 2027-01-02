/**
 * Satış raporu eşikleri (u-rapor-satis): ödeme yöntemi başına POS
 * sağlayıcısı kesinti oranı, personel başına indirim eşiği, olağandışı ikram
 * ölçüsü ve personel-saat başı ciro alt eşiği. Hesap başına tek kayıt;
 * değiştirmek satış yönetimi izni ister, her değişiklik işlem geçmişine yazılır.
 * Raporlar bu değerleri sunucuda uygular (net tahsilat, eşik uyarısı).
 */
import AddIcon from '@mui/icons-material/Add';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import { Autocomplete, Button, Dialog, DialogActions, DialogContent, DialogTitle, IconButton, InputAdornment, Stack, TextField, Typography } from '@mui/material';
import { useEffect, useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { fmtDate } from '../../../lib/format';
import { type SalesThresholds, type SalesThresholdsInput, useSalesThresholds, useSaveSalesThresholds } from '../../../lib/reportShortcuts';
import { currentLocale, t as translate } from '../../../i18n';

type Draft = { fees: { label: string; percent: string }[]; discountPercent: string; discountAmount: string; treatFactor: string; treatMin: string; staffHourMin: string; workHoursDiff: string };

const text = (n: number | null, scale = 1) => (n === null ? '' : String(n / scale).replace('.', ','));
/** Boş: null; geçersiz: 'invalid'; aksi hâlde sayı (en çok iki ondalık, sınır içinde). */
export function parseNum(raw: string, min: number, max: number): number | null | 'invalid' {
  const t = raw.trim().replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n < min || n > max || Math.round(n * 100) !== Math.round(n * 100 * 1e6) / 1e6) return 'invalid';
  return n;
}

function toDraft(t: SalesThresholds): Draft {
  return {
    fees: t.paymentFees.map((f) => ({ label: f.label, percent: text(f.percent) })),
    discountPercent: text(t.discountStaffPercent),
    discountAmount: text(t.discountStaffAmount, 100),
    treatFactor: text(t.treatFactor),
    treatMin: text(t.treatMin, 100),
    staffHourMin: text(t.staffHourMin, 100),
    // Kapatma turu (51): ekranda saat, sunucuda dakika.
    workHoursDiff: text(t.workHoursDiffMin ?? null, 60),
  };
}

/** Taslağı API gövdesine çevirir; hatalı alan varsa adlarıyla döner. */
export function toInput(d: Draft): { input: SalesThresholdsInput | null; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const keys = new Set<string>();
  const paymentFees = d.fees.map((f, i) => {
    const p = parseNum(f.percent, 0, 20);
    const key = f.label.trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');
    if (!key) errors[`fee${i}`] = translate('Yöntem adını yazın');
    else if (keys.has(key)) errors[`fee${i}`] = translate('Bu yöntem iki kez yazılmış');
    else if (p === 'invalid' || p === null) errors[`fee${i}`] = translate('0 ile 20 arasında, en çok iki ondalık');
    keys.add(key);
    return { label: f.label.trim(), percent: typeof p === 'number' ? p : 0 };
  });
  const money = (raw: string, name: string, min: number) => {
    const n = parseNum(raw, min, 20_000_000);
    if (n === 'invalid') { errors[name] = translate('En az {toLocaleString} TL, en çok iki ondalık', { toLocaleString: min.toLocaleString(currentLocale()) }); return null; }
    return n === null ? null : Math.round(n * 100);
  };
  const discountPercent = parseNum(d.discountPercent, 0.01, 100);
  if (discountPercent === 'invalid') errors.discountPercent = translate('0 ile 100 arasında');
  const treatFactor = parseNum(d.treatFactor, 1, 10);
  if (treatFactor === 'invalid') errors.treatFactor = translate('1 ile 10 kat arasında');
  const workHoursDiff = parseNum(d.workHoursDiff, 0.25, 100);
  if (workHoursDiff === 'invalid') errors.workHoursDiff = translate('0,25 ile 100 saat arasında');
  const input: SalesThresholdsInput = {
    paymentFees,
    discountStaffPercent: discountPercent === 'invalid' ? null : discountPercent,
    discountStaffAmount: money(d.discountAmount, 'discountAmount', 0.01),
    treatFactor: treatFactor === 'invalid' ? null : treatFactor,
    treatMin: money(d.treatMin, 'treatMin', 0),
    staffHourMin: money(d.staffHourMin, 'staffHourMin', 0.01),
    workHoursDiffMin: workHoursDiff === 'invalid' || workHoursDiff === null ? null : Math.round(workHoursDiff * 60),
  };
  return { input: Object.keys(errors).length ? null : input, errors };
}

export function SalesThresholdsDialog({ open, onClose, labels }: { open: boolean; onClose(): void; labels: string[] }) {
  const thresholds = useSalesThresholds(open);
  const save = useSaveSalesThresholds();
  const [draft, setDraft] = useState<Draft | null>(null);
  useEffect(() => {
    if (thresholds.data) setDraft(toDraft(thresholds.data));
  }, [thresholds.data]);
  const manage = !!thresholds.data?.canManage;
  const { input, errors } = draft ? toInput(draft) : { input: null, errors: {} as Record<string, string> };
  const set = (patch: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...patch } : d));
  const free = labels.filter((l) => !draft?.fees.some((f) => f.label.trim().toLocaleLowerCase('tr') === l.toLocaleLowerCase('tr')));
  const submit = async () => {
    if (!input) return;
    await save.mutateAsync(input);
    onClose();
  };
  const field = (name: keyof Draft & string, label: string, unit: string, help: string) => (
    <TextField
      size="small"
      label={label}
      value={draft ? (draft[name] as string) : ''}
      onChange={(e) => set({ [name]: e.target.value } as Partial<Draft>)}
      disabled={!manage || save.isPending}
      error={!!errors[name]}
      helperText={errors[name] ?? help}
      slotProps={{ input: { endAdornment: <InputAdornment position="end">{unit}</InputAdornment> }, htmlInput: { inputMode: 'decimal' } }}
    />
  );
  return (
    <Dialog open={open} onClose={save.isPending ? undefined : onClose} fullWidth maxWidth="sm" aria-labelledby="thresholds-title">
      <DialogTitle id="thresholds-title">{translate('Satış raporu eşikleri')}</DialogTitle>
      <DialogContent>
        {thresholds.isLoading && <Loading rows={4} />}
        <ErrorAlert error={thresholds.error} onRetry={() => void thresholds.refetch()} />
        {draft && (
          <Stack spacing={2.5} sx={{ pt: 0.5 }}>
            <Stack spacing={1.5} component="section" aria-labelledby="fees-title">
              <Typography id="fees-title" variant="subtitle2">{translate('Ödeme kesinti oranları')}</Typography>
              <Typography variant="body2" color="text.secondary">
                {translate('POS sağlayıcısının (banka, sanal POS) yöntem başına kestiği yüzde. Kasa özeti ve ödeme kırılımında net tahsilat bu oranla hesaplanır. Oranı girilmeyen yöntemin kesintisi boş kalır.')}
              </Typography>
              {draft.fees.length === 0 && <Typography variant="body2" color="text.secondary">{translate('Henüz oran girilmedi.')}</Typography>}
              {draft.fees.map((f, i) => (
                <Stack key={i} direction="row" spacing={1} alignItems="flex-start">
                  <Autocomplete
                    freeSolo
                    options={free}
                    value={f.label}
                    onInputChange={(_, v) => set({ fees: draft.fees.map((x, j) => (j === i ? { ...x, label: v } : x)) })}
                    disabled={!manage || save.isPending}
                    sx={{ flex: 2, minWidth: 0 }}
                    renderInput={(p) => <TextField {...p} size="small" label={translate('Ödeme yöntemi')} error={!!errors[`fee${i}`]} helperText={errors[`fee${i}`]} />}
                  />
                  <TextField
                    size="small"
                    label={translate('Kesinti')}
                    value={f.percent}
                    onChange={(e) => set({ fees: draft.fees.map((x, j) => (j === i ? { ...x, percent: e.target.value } : x)) })}
                    disabled={!manage || save.isPending}
                    sx={{ flex: 1, minWidth: 90 }}
                    slotProps={{ input: { startAdornment: <InputAdornment position="start">%</InputAdornment> }, htmlInput: { inputMode: 'decimal', 'aria-label': translate('{yontem} kesinti oranı', { yontem: f.label || translate('Yöntem') }) } }}
                  />
                  {manage && (
                    <IconButton aria-label={translate('{yontem} oranını kaldır', { yontem: f.label || translate('Yöntem') })} onClick={() => set({ fees: draft.fees.filter((_, j) => j !== i) })} disabled={save.isPending}>
                      <DeleteIcon />
                    </IconButton>
                  )}
                </Stack>
              ))}
              {manage && (
                <Button size="small" startIcon={<AddIcon />} sx={{ alignSelf: 'flex-start' }} disabled={save.isPending}
                  onClick={() => set({ fees: [...draft.fees, { label: free[0] ?? '', percent: '' }] })}>
                  {translate('Yöntem ekle')}
                </Button>
              )}
            </Stack>
            <Stack spacing={1.5} component="section" aria-labelledby="discount-title">
              <Typography id="discount-title" variant="subtitle2">{translate('İndirim eşiği (personel başına, dönemde)')}</Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                {field('discountPercent', translate('İndirim oranı'), '%', translate('İndirim / indirim öncesi tutar'))}
                {field('discountAmount', translate('İndirim tutarı'), 'TL', translate('Dönemdeki toplam indirim'))}
              </Stack>
            </Stack>
            <Stack spacing={1.5} component="section" aria-labelledby="treat-title">
              <Typography id="treat-title" variant="subtitle2">{translate('Olağandışı ikram ve personel-saat')}</Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                {field('treatFactor', translate('İkram: ortalamanın katı'), 'kat', translate('Boşsa 2 kat'))}
                {field('treatMin', translate('İkram: en az tutar'), 'TL', translate('Boşsa 50 TL'))}
              </Stack>
              {field('staffHourMin', translate('Saat başı ciro alt eşiği'), 'TL', translate('Altında kalan personel "Personel saat başı ciro" raporunda ve abonelik uyarısında işaretlenir'))}
            </Stack>
            <Stack spacing={1.5} component="section" aria-labelledby="work-hours-title">
              <Typography id="work-hours-title" variant="subtitle2">{translate('Çalışma saati farkı')}</Typography>
              {field(
                'workHoursDiff',
                translate('Planlanan–gerçekleşen fark eşiği'),
                translate('saat'),
                translate('Dönemde planlanan vardiya ile gerçekleşen çalışma arasındaki farkı bu kadarı aşan kişi, rapor aboneliğinin "Eşik uyarıları" bölümüne yazılır. Boş: uyarı yok.'),
              )}
            </Stack>
            {thresholds.data?.updatedAt && (
              <Typography variant="caption" color="text.secondary">
                {translate('Son değişiklik:')}{' '}{fmtDate(thresholds.data.updatedAt.slice(0, 10))}{thresholds.data.updatedByName ? ` · ${thresholds.data.updatedByName}` : ''}
              </Typography>
            )}
            {!manage && <Typography variant="body2" color="text.secondary">{translate('Değiştirmek için satış yönetimi yetkisi gerekir.')}</Typography>}
          </Stack>
        )}
        <ErrorAlert error={save.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={save.isPending}>{manage ? translate('Vazgeç') : translate('Kapat')}</Button>
        {manage && (
          <Button variant="contained" disabled={!input || save.isPending} onClick={() => void submit()}>
            {translate('Kaydet')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
