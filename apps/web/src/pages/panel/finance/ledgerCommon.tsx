/**
 * Cari ve fatura ekranlarının ortak parçaları: kapsam (şube ve işletme
 * seçimi), etiket rozetleri ve seçici, cari seçici, gerekçeli onay penceresi.
 */
import { Autocomplete, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, MenuItem, Stack, TextField } from '@mui/material';
import { useMemo, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { type InvoiceKind, LEDGER_READERS, type LedgerTag, type Party, type PartyRole, TAG_COLOR, tagFitsKind, useLedgerScope, useLedgerTags, useParties } from '../../../lib/ledger';
import { canAny } from '../../../lib/permissions';
import { useAccess } from '../../../lib/session';
import { useSharedBranch } from '../../../lib/sharedBranch';

/** Kişinin cari ve fatura ekranlarında kullanabildiği şubeler; seçim ekranlar arasında korunur. */
export function useLedgerBranches() {
  const scope = useLedgerScope();
  const branches = useMemo(
    () =>
      (scope.data?.items ?? []).map((b) => ({
        id: b.branchId,
        name: b.branchName,
        businessId: b.businessId,
        businessName: b.businessName,
        canManage: b.canCreate,
        canCreate: b.canCreate,
        canApprove: b.canApprove,
        canDelete: b.canDelete,
        canView: b.canView,
        canDefine: b.canManage,
      })),
    [scope.data],
  );
  const [branchId, setBranchId] = useSharedBranch(scope.data ? branches : undefined);
  const businesses = scope.data?.businesses ?? [];
  const [pickedBusiness, setPickedBusiness] = useState('');
  const ofBranch = branches.find((b) => b.id === branchId)?.businessId;
  const businessId = ofBranch ?? (businesses.some((b) => b.id === pickedBusiness) ? pickedBusiness : businesses[0]?.id);
  return { scope, branches, branchId, setBranchId, businesses, businessId, setBusinessId: setPickedBusiness };
}

export type LedgerBranch = ReturnType<typeof useLedgerBranches>['branches'][number];

/** Birden çok işletmesi olan hesapta işletme seçimi (kartlar ve tanımlar işletme düzeyindedir). */
export function BusinessSelect({ businesses, value, onChange }: { businesses: { id: string; name: string }[]; value: string | undefined; onChange(id: string): void }) {
  if (businesses.length < 2) return null;
  return (
    <TextField select size="small" label="İşletme" value={value ?? ''} onChange={(e) => onChange(e.target.value)} sx={{ minWidth: 200 }}>
      {businesses.map((b) => (
        <MenuItem key={b.id} value={b.id}>
          {b.name}
        </MenuItem>
      ))}
    </TextField>
  );
}

export function TagChip({ tag, onDelete }: { tag: LedgerTag; onDelete?: () => void }) {
  const c = TAG_COLOR[tag.color] ?? TAG_COLOR.gray;
  return (
    <Chip
      size="small"
      label={tag.archived ? `${tag.name} (arşivli)` : tag.name}
      onDelete={onDelete}
      sx={(theme) => {
        const dark = theme.palette.mode === 'dark';
        const fg = dark ? c.bg : c.fg;
        return { bgcolor: dark ? c.fg : c.bg, color: fg, fontWeight: 600, '& .MuiChip-deleteIcon': { color: fg } };
      }}
    />
  );
}

export function TagChips({ tags }: { tags: LedgerTag[] }) {
  if (!tags.length) return null;
  return (
    <Stack direction="row" spacing={0.5} useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
      {tags.map((t) => (
        <TagChip key={t.id} tag={t} />
      ))}
    </Stack>
  );
}

/**
 * Etiket seçici. `kind` verilirse yalnızca o belge türüne uyan yönler çıkar;
 * `expenseSide` gider ve sabit maliyet içindir (gelir etiketleri çıkmaz).
 * Kayıtta duran arşivli etiket seçili kalır, yenisi eklenemez.
 */
export function TagPicker(props: {
  businessId: string | undefined;
  value: LedgerTag[];
  onChange(tags: LedgerTag[]): void;
  kind?: InvoiceKind;
  expenseSide?: boolean;
  label?: string;
  size?: 'small' | 'medium';
  disabled?: boolean;
}) {
  const tags = useLedgerTags(props.businessId);
  const options = (tags.data?.items ?? []).filter((t) => (props.expenseSide ? t.direction !== 'INCOME' : props.kind ? tagFitsKind(t, props.kind) : true));
  return (
    <Autocomplete
      multiple
      size={props.size ?? 'small'}
      disabled={props.disabled}
      options={options as LedgerTag[]}
      value={props.value}
      onChange={(_, v) => props.onChange(v.slice(0, 10))}
      getOptionLabel={(t) => t.name}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      noOptionsText={tags.data ? 'Etiket yok. Etiketler ekranından ekleyebilirsiniz.' : 'Yükleniyor…'}
      renderTags={(value, getTagProps) =>
        value.map((t, i) => {
          const { key, onDelete } = getTagProps({ index: i });
          return <TagChip key={key} tag={t} onDelete={() => onDelete(null)} />;
        })
      }
      renderInput={(params) => <TextField {...params} label={props.label ?? 'Etiketler'} />}
    />
  );
}

/** Süzgeç için tek etiket seçimi. */
export function TagFilter({ businessId, value, onChange }: { businessId: string | undefined; value: string; onChange(id: string): void }) {
  const tags = useLedgerTags(businessId, true);
  const items = tags.data?.items ?? [];
  if (!businessId || items.length === 0) return null;
  return (
    <TextField select size="small" label="Etiket" value={items.some((t) => t.id === value) ? value : ''} onChange={(e) => onChange(e.target.value)} sx={{ minWidth: 150 }}>
      <MenuItem value="">Bütün etiketler</MenuItem>
      {items.map((t) => (
        <MenuItem key={t.id} value={t.id}>
          {t.name}
          {t.archived ? ' (arşivli)' : ''}
        </MenuItem>
      ))}
    </TextField>
  );
}

/** Cari kart seçici: ada göre arar. `role` verilirse yalnızca tedarikçiler ya da müşteriler. */
export function PartySelect(props: {
  businessId: string | undefined;
  role?: PartyRole;
  value: string | null;
  onChange(party: Party | null): void;
  label: string;
  required?: boolean;
  disabled?: boolean;
  /** Seçili kart arşivdeyse listede görünmez; adı buradan gösterilir. */
  fallbackName?: string | null;
  sx?: object;
}) {
  const list = useParties({ businessId: props.businessId, role: props.role }, !!props.businessId);
  const options = list.data?.items ?? [];
  const selected = options.find((p) => p.id === props.value) ?? (props.value && props.fallbackName ? ({ id: props.value, name: props.fallbackName } as Party) : null);
  return (
    <Autocomplete
      size="small"
      fullWidth
      disabled={props.disabled}
      options={options}
      value={selected}
      onChange={(_, v) => props.onChange(v)}
      getOptionLabel={(p) => p.name}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      noOptionsText={list.data ? 'Cari kart bulunamadı.' : 'Yükleniyor…'}
      sx={props.sx}
      renderInput={(params) => <TextField {...params} label={props.label} required={props.required} />}
    />
  );
}

/**
 * Gider ve sabit maliyet formundaki tedarikçi alanı: serbest metin yazılır
 * ya da tedarikçi kartlarından seçilir. Yazılan ad bir kartla aynıysa kayıt
 * o karta bağlanır.
 */
export function SupplierField(props: {
  businessId: string | undefined;
  supplierId: string | null;
  supplierName: string;
  onChange(v: { supplierId: string | null; supplierName: string }): void;
  label: string;
}) {
  const access = useAccess().data;
  const list = useParties({ businessId: props.businessId, role: 'SUPPLIER' }, !!props.businessId && canAny(access, LEDGER_READERS));
  const options = list.data?.items ?? [];
  const key = (v: string) => v.trim().toLocaleLowerCase('tr-TR');
  return (
    <Autocomplete
      freeSolo
      size="small"
      fullWidth
      options={options.map((p) => p.name)}
      inputValue={props.supplierName}
      onInputChange={(_, v) => props.onChange({ supplierId: options.find((p) => key(p.name) === key(v))?.id ?? null, supplierName: v })}
      renderInput={(params) => (
        <TextField {...params} label={props.label} helperText={props.supplierId ? 'Tedarikçi kartına bağlı' : undefined} slotProps={{ htmlInput: { ...params.inputProps, maxLength: 120 } }} />
      )}
    />
  );
}

/** Gerekçe isteyen onay penceresi: reddetme, onayı kaldırma, iptal. */
export function ReasonDialog(props: {
  open: boolean;
  title: string;
  text: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  error?: unknown;
  onConfirm(reason: string): void;
  onClose(): void;
}) {
  const [reason, setReason] = useState('');
  const ok = reason.trim().length >= 3;
  return (
    <Dialog open={props.open} onClose={props.onClose} maxWidth="xs" fullWidth>
      <DialogTitle>{props.title}</DialogTitle>
      <DialogContent>
        <ErrorAlert error={props.error} />
        <DialogContentText sx={{ mb: 2 }}>{props.text}</DialogContentText>
        <TextField
          size="small"
          label="Gerekçe"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          required
          fullWidth
          multiline
          minRows={2}
          autoFocus
          helperText="En az 3 karakter. Gerekçe kayıt altına alınır."
          slotProps={{ htmlInput: { maxLength: 300 } }}
        />
      </DialogContent>
      <DialogActions>
        <Button onClick={props.onClose}>Vazgeç</Button>
        <Button variant="contained" color={props.danger ? 'error' : 'primary'} disabled={!ok || props.busy} onClick={() => props.onConfirm(reason.trim())}>
          {props.confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Sayıların hizalı durduğu tablo hücresi biçimi. */
export const NUM = { whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } as const;

export function PrintButton({ label = 'Yazdır' }: { label?: string }) {
  return (
    <Box sx={{ displayPrint: 'none' }}>
      <Button size="small" variant="outlined" onClick={() => window.print()}>
        {label}
      </Button>
    </Box>
  );
}
