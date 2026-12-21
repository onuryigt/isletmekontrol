/**
 * Üretim ekranının ortak parçaları: durum etiketi, ilerleme çubuğu, malzeme
 * ihtiyacı tablosu ve reçete satırı düzenleyicisi.
 */
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { Alert, Box, Button, Card, Chip, IconButton, LinearProgress, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';

import { fmtMoney } from '../../../lib/format';
import { type Requirement, STATUS_TONE, WORK_ORDER_STATUS_LABEL, type WorkOrderStatus } from '../../../lib/production';
import { fmtQty, type LookupProduct, parseQty, type UnitRef } from '../../../lib/stock';
import { numCell, ProductPicker, QtyField, unitsOfFamily } from '../stock/common';

export function StatusChip({ status, label }: { status: WorkOrderStatus; label?: string }) {
  const tone = STATUS_TONE[status] ?? 'default';
  return <Chip size="small" color={tone} variant={tone === 'default' ? 'outlined' : 'filled'} label={label ?? WORK_ORDER_STATUS_LABEL[status] ?? status} />;
}

export function Progress({ value, label }: { value: number; label: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <Stack direction="row" spacing={1} alignItems="center" sx={{ minWidth: 110 }}>
      <LinearProgress variant="determinate" value={v} aria-label={label} sx={{ flex: 1, height: 6, borderRadius: 3 }} color={v >= 100 ? 'success' : 'primary'} />
      <Typography variant="caption" sx={numCell}>
        %{v}
      </Typography>
    </Stack>
  );
}

/** Malzeme ihtiyacı ve depodaki miktar; eksik satırlar kırmızı. */
export function RequirementTable({ data, label = 'Malzeme ihtiyacı' }: { data: Requirement; label?: string }) {
  return (
    <Stack spacing={1}>
      {data.short ? (
        <Alert severity="warning">
          Depoda yetmeyen malzeme var ({data.items.filter((i) => i.shortage > 0).length} kalem). Üretim kaydında stok yetmezse kayıt durur; stok düzeltme yetkisi olan kişi yine de kaydedebilir.
        </Alert>
      ) : (
        <Alert severity="success">Malzemeler depoda yeterli.</Alert>
      )}
      <TableContainer component={Card} variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small" aria-label={label}>
          <TableHead>
            <TableRow>
              <TableCell>Malzeme</TableCell>
              <TableCell align="right">Gereken</TableCell>
              <TableCell align="right">Depoda</TableCell>
              <TableCell align="right">Eksik</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {data.items.map((i) => (
              <TableRow key={i.productId} sx={i.shortage > 0 ? { bgcolor: (t) => alpha(t.palette.error.main, 0.08) } : undefined}>
                <TableCell>{i.productName}</TableCell>
                <TableCell align="right" sx={numCell}>
                  {fmtQty(i.required)} {i.unit}
                </TableCell>
                <TableCell align="right" sx={numCell}>
                  {fmtQty(i.available)} {i.unit}
                </TableCell>
                <TableCell align="right" sx={{ ...numCell, color: i.shortage > 0 ? 'error.main' : undefined, fontWeight: i.shortage > 0 ? 600 : undefined }}>
                  {i.shortage > 0 ? `${fmtQty(i.shortage)} ${i.unit}` : '–'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableContainer>
      <Typography variant="body2" color="text.secondary">
        {data.batches} sefer üretim
        {data.totalCost !== null && ` · Tahmini maliyet ${fmtMoney(data.totalCost)}`}
        {data.unitCost !== null && ` (birimi ${fmtMoney(data.unitCost)})`}
        {data.totalCost !== null && data.costIncomplete && ' · bazı malzemelerin maliyeti bilinmiyor'}
      </Typography>
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Reçete satırları
// ---------------------------------------------------------------------------

export interface LineDraft {
  key: number;
  productId: string;
  quantity: string;
  unitId: string;
}

let seq = 0;
export const newLine = (l?: { productId: string; quantity: number; unitId: string }): LineDraft => ({
  key: ++seq,
  productId: l?.productId ?? '',
  quantity: l ? String(l.quantity).replace('.', ',') : '',
  unitId: l?.unitId ?? '',
});

/** Satırları gönderilecek biçime çevirir; hata varsa metni döner. */
export function linesOut(lines: LineDraft[], products: LookupProduct[]): { productId: string; quantity: number; unitId: string }[] | string {
  const out = [];
  for (const [i, l] of lines.filter((x) => x.productId).entries()) {
    const name = products.find((p) => p.id === l.productId)?.name ?? `${i + 1}. satır`;
    const q = parseQty(l.quantity);
    if (!q || q <= 0) return `${name} için miktarı sıfırdan büyük bir sayı olarak girin.`;
    if (!l.unitId) return `${name} için birimi seçin.`;
    out.push({ productId: l.productId, quantity: q, unitId: l.unitId });
  }
  if (!out.length) return 'Reçeteye en az bir malzeme ekleyin.';
  return out;
}

/** Malzeme satırları: ürün, miktar, birim (stok ekranlarındaki ürün seçiciyle). */
export function LinesEditor(props: { lines: LineDraft[]; onChange(lines: LineDraft[]): void; products: LookupProduct[]; units: UnitRef[]; exclude?: string | null }) {
  const products = props.exclude ? props.products.filter((p) => p.id !== props.exclude) : props.products;
  const set = (key: number, patch: Partial<LineDraft>) => props.onChange(props.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const drop = (key: number) => props.onChange(props.lines.length > 1 ? props.lines.filter((l) => l.key !== key) : [newLine()]);
  return (
    <Stack spacing={1} role="group" aria-label="Malzemeler">
      {props.lines.map((l, i) => {
        const p = products.find((x) => x.id === l.productId);
        const options = p ? unitsOfFamily(props.units, p.family, p.displayUnitId ?? p.unitId) : [];
        return (
          <Box key={l.key} sx={{ display: 'grid', gap: 1, alignItems: 'start', gridTemplateColumns: { xs: '1fr 1fr 40px', md: 'minmax(200px, 3fr) 120px 110px 40px' } }}>
            <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
              <ProductPicker products={products} value={l.productId} onChange={(prod) => set(l.key, { productId: prod?.id ?? '', unitId: prod ? (prod.displayUnitId ?? prod.unitId) : '' })} label={`${i + 1}. malzeme`} fullWidth />
            </Box>
            <QtyField label="Miktar" value={l.quantity} onChange={(quantity) => set(l.key, { quantity })} disabled={!p} slotProps={{ htmlInput: { 'aria-label': `${i + 1}. malzeme miktarı` } }} />
            <TextField select size="small" label="Birim" value={options.some((u) => u.id === l.unitId) ? l.unitId : ''} onChange={(e) => set(l.key, { unitId: e.target.value })} disabled={!p}>
              {options.map((u) => (
                <MenuItem key={u.id} value={u.id}>
                  {u.abbreviation}
                </MenuItem>
              ))}
            </TextField>
            <IconButton size="small" aria-label={`${i + 1}. malzemeyi sil`} onClick={() => drop(l.key)} sx={{ mt: 0.25 }}>
              <DeleteOutlineIcon fontSize="small" />
            </IconButton>
          </Box>
        );
      })}
      <Box>
        <Button size="small" startIcon={<AddIcon />} onClick={() => props.onChange([...props.lines, newLine()])} disabled={props.lines.length >= 60}>
          Malzeme ekle
        </Button>
      </Box>
    </Stack>
  );
}
