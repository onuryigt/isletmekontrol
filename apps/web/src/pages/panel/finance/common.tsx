/**
 * Gider ve kasa ekranlarının ortak parçaları: şube ve tarih süzgeci, TL
 * giriş kutusu, dışa aktarma düğmeleri, belge (fiş, fatura) satırı.
 */
import AttachFileIcon from '@mui/icons-material/AttachFile';
import DownloadIcon from '@mui/icons-material/Download';
import { Box, Button, Chip, InputAdornment, ListSubheader, MenuItem, Stack, TextField, type TextFieldProps, Typography } from '@mui/material';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';

import { FilterRow } from '../../../components/ui';
import { isMixedCurrency } from '../../../components/MixedCurrencyNotice';
import { ErrorAlert } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { type FinanceBranchSetting, type FinanceDocument, FINANCE_INVALIDATE, monthStart, type RangeFilter, shiftDay, useFinanceBranches } from '../../../lib/finance';
import { dayKey, fmtMoney } from '../../../lib/format';
import { regionOptions, useRegionMap } from '../../../lib/network';
import { can, canAny } from '../../../lib/permissions';
import { useAccountMutation, useAccountQuery } from '../../../lib/queries';
import { useSharedBranch } from '../../../lib/sharedBranch';
import { useAccess, useSession } from '../../../lib/session';
import { t } from '../../../i18n';

/** Bugünün yerel günü. Şubenin iş günü sunucudan gelir; bu yalnızca süzgecin başlangıcıdır. */
export const todayKey = () => dayKey(new Date());

/** Modüldeki şubeler (kişinin kapsadıkları) ve ekranlar arasında korunan şube seçimi. */
export function useFinanceScope() {
  const settings = useFinanceBranches();
  const branches = useMemo(
    () => (settings.data?.items ?? []).map((b) => ({ id: b.branchId, name: b.branchName, businessId: b.businessId, businessName: b.businessName, canManage: b.canManage })),
    [settings.data],
  );
  const [branchId, setBranchId] = useSharedBranch(settings.data ? branches : undefined);
  return { settings, branches, branchId, setBranchId };
}

/** Kasa kapanışı giren kişi: muhasebeyi görmez, yalnız kendi şubelerini görür. */
const CLOSING_ONLY = ['CASH_CLOSE_SUBMIT', 'CASH_CLOSE_EDIT', 'CASH_CLOSE_DELETE', 'FINANCE_APPROVE'] as const;

/** Kasa kapanışının şubeleri. Muhasebeyi göremeyene şubeler, kapanış izninin kapsamından gelir. */
export function useClosingScope() {
  const access = useAccess().data;
  const finance = canAny(access, ['FINANCE_VIEW', 'FINANCE_MANAGE']);
  const permission = CLOSING_ONLY.find((p) => can(access, p));
  const settings = useFinanceBranches(!!access && finance);
  const own = useAccountQuery<{ id: string; name: string; businessId: string; businessName: string }[]>('closing-branches', `/me/branches?permission=${permission ?? ''}`, !!access && !finance && !!permission);
  const branches = useMemo(
    () =>
      finance
        ? (settings.data?.items ?? []).map((b) => ({ id: b.branchId, name: b.branchName, businessId: b.businessId, businessName: b.businessName, canManage: b.canManage }))
        : (own.data ?? []).map((b) => ({ id: b.id, name: b.name, businessId: b.businessId, businessName: b.businessName, canManage: false })),
    [finance, settings.data, own.data],
  );
  const [branchId, setBranchId] = useSharedBranch(settings.data || own.data ? branches : undefined);
  return { branches, branchId, setBranchId };
}

export type ScopeBranch = ReturnType<typeof useFinanceScope>['branches'][number];

export function branchLabel(b: { name: string; businessName: string }, all: { businessId: string }[]): string {
  return new Set(all.map((x) => x.businessId)).size > 1 ? `${b.businessName} · ${b.name}` : b.name;
}

export function FinanceBranchSelect(props: {
  branches: ScopeBranch[];
  value: string;
  onChange(id: string): void;
  allLabel?: string;
  label?: string;
  required?: boolean;
  fullWidth?: boolean;
  disabled?: boolean;
}) {
  // Bölge tanımı varsa şubeler bölge › alan başlıkları altında (k-ag).
  const regions = useRegionMap(props.branches.length);
  const showAll = props.allLabel !== undefined && props.value === '' && props.branches.length > 0;
  return (
    <TextField
      select
      size="small"
      label={props.label ?? t('Şube')}
      value={props.branches.some((b) => b.id === props.value) ? props.value : ''}
      slotProps={showAll ? { select: { displayEmpty: true }, inputLabel: { shrink: true } } : undefined}
      onChange={(e) => props.onChange(e.target.value)}
      required={props.required}
      fullWidth={props.fullWidth}
      disabled={props.disabled}
      sx={props.fullWidth ? undefined : { minWidth: 200 }}
    >
      {props.allLabel !== undefined && <MenuItem value="">{props.allLabel}</MenuItem>}
      {regionOptions(props.branches, regions, (b) => (
        <MenuItem key={b.id} value={b.id}>
          {branchLabel(b, props.branches)}
        </MenuItem>
      ), (label) => <ListSubheader key={`h:${label}`}>{label}</ListSubheader>)}
    </TextField>
  );
}

/** Varsayılan aralık: bu ayın başından bugüne. */
export function defaultRange(days?: number): { from: string; to: string } {
  const to = todayKey();
  return { from: days ? shiftDay(to, -(days - 1)) : monthStart(to), to };
}

export function useRange(days?: number) {
  const [range, setRange] = useState(() => defaultRange(days));
  const error = range.from && range.to && range.from > range.to ? t('Başlangıç günü bitişten sonra olamaz.') : null;
  return { range, setRange, error };
}

export function DayField(props: { label: string; value: string; onChange(v: string): void; max?: string; min?: string; required?: boolean; fullWidth?: boolean; disabled?: boolean }) {
  return (
    <TextField
      size="small"
      type="date"
      label={props.label}
      value={props.value}
      onChange={(e) => props.onChange(e.target.value)}
      required={props.required}
      fullWidth={props.fullWidth}
      disabled={props.disabled}
      slotProps={{ inputLabel: { shrink: true }, htmlInput: { max: props.max, min: props.min } }}
    />
  );
}

/** Şube + tarih aralığı süzgeci; ek süzgeçler `children` ile eklenir. */
export function FilterBar(props: {
  branches: ScopeBranch[];
  branchId: string;
  onBranch(id: string): void;
  range: { from: string; to: string };
  onRange(r: { from: string; to: string }): void;
  children?: ReactNode;
}) {
  return (
    <FilterRow direction="row" spacing={1.5} useFlexGap flexWrap="wrap" sx={{ mb: 2 }} role="group" aria-label={t('Süzgeçler')}>
      <FinanceBranchSelect branches={props.branches} value={props.branchId} onChange={props.onBranch} allLabel={t('Bütün şubeler')} />
      <DayField label={t('Başlangıç')} value={props.range.from} onChange={(from) => props.onRange({ ...props.range, from })} />
      <DayField label={t('Bitiş')} value={props.range.to} onChange={(to) => props.onRange({ ...props.range, to })} />
      {props.children}
    </FilterRow>
  );
}

export const filterOf = (range: { from: string; to: string }, branchId: string): RangeFilter => ({ from: range.from, to: range.to, branchId });

/** TL giriş kutusu: "1250,50" yazılır; kuruşa çeviren `kurusOf`. */
export function MoneyField(props: Omit<TextFieldProps, 'onChange' | 'value'> & { value: string; onChange(v: string): void }) {
  const { value, onChange, slotProps, ...rest } = props;
  return (
    <TextField
      size="small"
      {...rest}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      slotProps={{
        ...slotProps,
        htmlInput: { inputMode: 'decimal', ...(slotProps?.htmlInput as object | undefined) },
        input: { startAdornment: <InputAdornment position="start">₺</InputAdornment>, ...(slotProps?.input as object | undefined) },
      }}
    />
  );
}

export function Money({ v }: { v: number | null | undefined }) {
  return <>{v === null || v === undefined ? '–' : fmtMoney(v)}</>;
}

/** CSV ve Excel indirme. `path` sorgu metniyle birlikte `/export` adresidir. */
type ExportProps = { pdf?: boolean; path: string; name: string; disabled?: boolean; onMixedCurrency?(error: unknown): void };

export function ExportButtons(props: ExportProps) {
  return <ExportForScope key={props.path} {...props} />;
}

function ExportForScope({ path, name, pdf, disabled, onMixedCurrency }: ExportProps) {
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = !disabled;
    return () => { active.current = false; };
  }, [disabled]);
  const run = async (format: 'csv' | 'xlsx' | 'pdf') => {
    setBusy(true);
    setError(null);
    try {
      const sep = path.includes('?') ? '&' : '?';
      const file = await api.download(`${path}${sep}format=${format}`, `${name}.${format}`);
      if (active.current) saveBlob(file.blob, file.filename);
    } catch (e) {
      if (!active.current) return;
      if (isMixedCurrency(e) && onMixedCurrency) onMixedCurrency(e);
      else setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
        <Button size="small" variant="outlined" startIcon={<DownloadIcon />} disabled={busy || disabled || isMixedCurrency(error)} onClick={() => void run('csv')}>
          {t('CSV')}
        </Button>
        <Button size="small" variant="outlined" startIcon={<DownloadIcon />} disabled={busy || disabled || isMixedCurrency(error)} onClick={() => void run('xlsx')}>
          {t('Excel')}
        </Button>
        {pdf && <Button size="small" variant="outlined" startIcon={<DownloadIcon />} disabled={busy || disabled || isMixedCurrency(error)} onClick={() => void run('pdf')}>
          {t('PDF indir')}
        </Button>}
      </Stack>
      {!!error && (
        <Box sx={{ mt: 1 }}>
          <ErrorAlert error={error} />
        </Box>
      )}
    </Box>
  );
}

const EXT: Record<string, string> = { 'application/pdf': 'pdf', 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };

/** Kayda ekli fiş ve faturalar: indir, kaldır, yenisini ekle (en çok 3 belge). */
export function Documents(props: {
  ownerType: 'EXPENSE' | 'RECURRING_COST' | 'OTHER_PAYMENT' | 'INVOICE' | 'CHEQUE';
  ownerId: string;
  documents: FinanceDocument[];
  canManage: boolean;
  /** Yenilenecek ek sorgular (ör. çek ayrıntısı). */
  invalidate?: string[];
}) {
  const keys = props.invalidate ? [...FINANCE_INVALIDATE, ...props.invalidate] : FINANCE_INVALIDATE;
  const { api } = useSession();
  const input = useRef<HTMLInputElement | null>(null);
  const [error, setError] = useState<unknown>(null);
  const upload = useAccountMutation((a, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return a.upload(`/finance/documents/${props.ownerType}/${props.ownerId}`, form);
  }, keys);
  const remove = useAccountMutation((a, id: string) => a.delete(`/finance/documents/${id}`), keys);
  const open = async (d: FinanceDocument) => {
    setError(null);
    try {
      const file = await api.download(`/finance/documents/${d.id}`, `belge.${EXT[d.mimeType] ?? 'dat'}`);
      saveBlob(file.blob, file.filename);
    } catch (e) {
      setError(e);
    }
  };
  return (
    <Box>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
        {props.documents.map((d, i) => (
          <Chip
            key={d.id}
            size="small"
            icon={<AttachFileIcon />}
            label={t('Belge {n}', { n: i + 1 })}
            onClick={() => void open(d)}
            onDelete={props.canManage ? () => remove.mutate(d.id) : undefined}
            aria-label={t('Belge {n}: indir', { n: i + 1 })}
          />
        ))}
        {props.canManage && props.documents.length < 3 && (
          <>
            <Button size="small" startIcon={<AttachFileIcon />} disabled={upload.isPending} onClick={() => input.current?.click()}>
              {t('Fiş ya da fatura ekle')}
            </Button>
            <input
              ref={input}
              type="file"
              hidden
              accept="image/png,image/jpeg,image/webp,application/pdf"
              aria-label={t('Belge dosyası')}
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) upload.mutate(file);
              }}
            />
          </>
        )}
        {!props.canManage && props.documents.length === 0 && (
          <Typography variant="body2" color="text.secondary">
            {t('Belge yok')}
          </Typography>
        )}
      </Stack>
      <ErrorAlert error={error ?? upload.error ?? remove.error} />
    </Box>
  );
}

export type { FinanceBranchSetting };
