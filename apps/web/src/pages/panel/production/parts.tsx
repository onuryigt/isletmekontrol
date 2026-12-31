/**
 * Üretim ekranının ortak parçaları: durum etiketi, ilerleme çubuğu, malzeme
 * ihtiyacı tablosu, reçete satırı ve rota (adım) düzenleyicisi.
 */
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { Alert, Box, Button, Card, Chip, IconButton, LinearProgress, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';

import { fmtMoney } from '../../../lib/format';
import { fmtMinutes, type ProductionLine, type RecipeStep, type Requirement, STATUS_TONE, WORK_ORDER_STATUS_LABEL, type WorkOrderStatus } from '../../../lib/production';
import { fmtQty, type LookupProduct, parseQty, type UnitRef } from '../../../lib/stock';
import { numCell, ProductPicker, QtyField, unitsOfFamily } from '../stock/common';
import { NetGross, recipeLineDelete, recipeLineGrid, type WasteDraft, wasteDraft, WasteField, wasteOut } from '../stock/recipeCosts';
import { t as translate } from '../../../i18n';
import { ShortageHelp, type ShortageHelpProps } from './ShortageHelp';

export function StatusChip({ status, label }: { status: WorkOrderStatus; label?: string }) {
  const tone = STATUS_TONE[status] ?? 'default';
  return <Chip size="small" color={tone} variant={tone === 'default' ? 'outlined' : 'filled'} label={label ?? translate(WORK_ORDER_STATUS_LABEL[status]) ?? status} />;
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
export function RequirementTable({ data, label = translate('Malzeme ihtiyacı'), help }: { data: Requirement; label?: string; help?: Omit<ShortageHelpProps, 'data'> }) {
  return (
    <Stack spacing={1}>
      {data.short ? (
        <Alert severity="warning">
          {data.items.some((i) => i.lotBlocked)
            ? translate('Depoda yetmeyen malzeme var ({n} kalem). Karantinadaki ya da geri çağrılan parti üretimde kullanılamaz; başka mal gelmeden kayıt yapılamaz.', { n: data.items.filter((i) => i.shortage > 0).length })
            : translate('Depoda yetmeyen malzeme var ({n} kalem). Üretim kaydında stok yetmezse kayıt durur; stok düzeltme yetkisi olan kişi yine de kaydedebilir.', { n: data.items.filter((i) => i.shortage > 0).length })}
        </Alert>
      ) : (
        <Alert severity="success">{translate('Malzemeler depoda yeterli.')}</Alert>
      )}
      {help && data.shortage && <ShortageHelp data={data} {...help} />}
      <TableContainer component={Card} variant="outlined" sx={{ overflowX: 'auto' }}>
        <Table size="small" aria-label={label}>
          <TableHead>
            <TableRow>
              <TableCell>{translate('Malzeme')}</TableCell>
              <TableCell align="right">{translate('Gereken')}</TableCell>
              <TableCell align="right">{translate('Depoda')}</TableCell>
              <TableCell align="right">{translate('Eksik|miktar')}</TableCell>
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
                  {!!i.blocked && <Typography variant="body2" color="text.secondary">{translate('ayrıca {miktar} karantinada', { miktar: `${fmtQty(i.blocked)} ${i.unit}` })}</Typography>}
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
        {translate('{n} sefer üretim', { n: data.batches })}
        {data.totalCost !== null && translate(' · Tahmini maliyet {tutar}', { tutar: fmtMoney(data.totalCost) })}
        {!!data.extraCost && translate(' · ek maliyetler {tutar}', { tutar: fmtMoney(data.extraCost) })}
        {data.unitCost !== null && translate(' (birimi {tutar})', { tutar: fmtMoney(data.unitCost) })}
        {data.totalCost !== null && data.costIncomplete && translate(' · bazı malzemelerin maliyeti bilinmiyor')}
      </Typography>
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Reçete satırları
// ---------------------------------------------------------------------------

export interface LineDraft extends WasteDraft {
  key: number;
  productId: string;
  quantity: string;
  unitId: string;
}

let seq = 0;
export const newLine = (l?: { productId: string; quantity: number; unitId: string; wastePercent?: number; wasteQuantity?: number }): LineDraft => ({
  key: ++seq,
  productId: l?.productId ?? '',
  quantity: l ? String(l.quantity).replace('.', ',') : '',
  unitId: l?.unitId ?? '',
  ...wasteDraft(l),
});

/** Satırları gönderilecek biçime çevirir; hata varsa metni döner. `wasteQuantity`: bkz. knowsWasteQuantity. */
export function linesOut(lines: LineDraft[], products: LookupProduct[], wasteQuantity?: boolean): { productId: string; quantity: number; unitId: string; wastePercent: number; wasteQuantity?: number }[] | string {
  const out = [];
  for (const [i, l] of lines.filter((x) => x.productId).entries()) {
    const name = products.find((p) => p.id === l.productId)?.name ?? translate('{sira}. satır', { sira: i + 1 });
    const q = parseQty(l.quantity);
    if (!q || q <= 0) return translate('{name} için miktarı sıfırdan büyük bir sayı olarak girin.', { name });
    if (!l.unitId) return translate('{name} için birimi seçin.', { name });
    const waste = wasteOut(l, wasteQuantity);
    if (!waste) return l.wasteIn === 'percent' ? translate('{name} için fire oranını 0 ile 95 arasında girin.', { name }) : translate('{name} için fire miktarını sayı olarak girin.', { name });
    out.push({ productId: l.productId, quantity: q, unitId: l.unitId, ...waste });
  }
  if (!out.length) return translate('Reçeteye en az bir malzeme ekleyin.');
  return out;
}

/** Malzeme satırları: ürün, miktar, birim (stok ekranlarındaki ürün seçiciyle). */
export function LinesEditor(props: { lines: LineDraft[]; onChange(lines: LineDraft[]): void; products: LookupProduct[]; units: UnitRef[]; exclude?: string | null; wasteQuantity?: boolean }) {
  const products = props.exclude ? props.products.filter((p) => p.id !== props.exclude) : props.products;
  const set = (key: number, patch: Partial<LineDraft>) => props.onChange(props.lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const drop = (key: number) => props.onChange(props.lines.length > 1 ? props.lines.filter((l) => l.key !== key) : [newLine()]);
  return (
    <Stack spacing={1} role="group" aria-label={translate('Malzemeler')}>
      {props.lines.map((l, i) => {
        const p = products.find((x) => x.id === l.productId);
        const options = p ? unitsOfFamily(props.units, p.family, p.displayUnitId ?? p.unitId) : [];
        const unit = options.find((u) => u.id === l.unitId)?.abbreviation ?? '';
        return (
          <Box key={l.key} sx={recipeLineGrid}>
            <Box sx={{ gridColumn: { xs: '1 / -1', md: 'auto' } }}>
              <ProductPicker products={products} value={l.productId} onChange={(prod) => set(l.key, { productId: prod?.id ?? '', unitId: prod ? (prod.displayUnitId ?? prod.unitId) : '' })} label={translate('{sira}. malzeme', { sira: i + 1 })} fullWidth />
            </Box>
            <QtyField label={translate('Miktar')} value={l.quantity} onChange={(quantity) => set(l.key, { quantity })} disabled={!p} slotProps={{ htmlInput: { 'aria-label': translate('{sira}. malzeme miktarı', { sira: i + 1 }) } }} />
            <TextField select size="small" label={translate('Birim')} value={options.some((u) => u.id === l.unitId) ? l.unitId : ''} onChange={(e) => set(l.key, { unitId: e.target.value })} disabled={!p}>
              {options.map((u) => (
                <MenuItem key={u.id} value={u.id}>
                  {u.abbreviation}
                </MenuItem>
              ))}
            </TextField>
            <WasteField value={l} quantity={l.quantity} onChange={({ waste, wasteIn }) => set(l.key, { waste, wasteIn })} disabled={!p} unit={props.wasteQuantity === false ? undefined : unit || translate('Birim')} label={l.wasteIn === 'percent' ? translate('{sira}. malzeme firesi (%)', { sira: i + 1 }) : translate('{sira}. malzeme firesi ({birim})', { sira: i + 1, birim: unit })} />
            <IconButton aria-label={translate('{sira}. malzemeyi sil', { sira: i + 1 })} onClick={() => drop(l.key)} sx={recipeLineDelete}>
              <DeleteOutlineIcon fontSize="small" />
            </IconButton>
            <NetGross quantity={l.quantity} waste={l} unit={unit} />
          </Box>
        );
      })}
      <Box>
        <Button size="small" startIcon={<AddIcon />} onClick={() => props.onChange([...props.lines, newLine()])} disabled={props.lines.length >= 60}>
          {translate('Malzeme ekle')}
        </Button>
      </Box>
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Rota (adımlar)
// ---------------------------------------------------------------------------

export interface StepDraft {
  key: string;
  name: string;
  lineId: string;
  minutes: string;
  setupMinutes: string;
}

let stepSeq = 0;
export const newStep = (s?: Pick<RecipeStep, 'name' | 'lineId' | 'minutes' | 'setupMinutes'>): StepDraft => ({
  key: `adim-${++stepSeq}`,
  name: s?.name ?? '',
  lineId: s?.lineId ?? '',
  minutes: s ? String(s.minutes) : '',
  setupMinutes: s?.setupMinutes ? String(s.setupMinutes) : '',
});

export type StepOut = { name: string; lineId: string | null; minutes: number; setupMinutes: number };

/** Taslak adımları gönderilecek biçime çevirir; hata varsa ileti döner. */
export function stepsOut(steps: StepDraft[]): StepOut[] | string {
  const out: StepOut[] = [];
  for (const [i, s] of steps.entries()) {
    const name = s.name.trim();
    if (!name) return translate('{sira}. adımın adını yazın.', { sira: i + 1 });
    const m = Number(s.minutes);
    if (!Number.isInteger(m) || m < 1 || m > 10080) return translate('{sira}. adım: süreyi 1–10080 arasında tam dakika girin.', { sira: i + 1 });
    const setup = s.setupMinutes.trim() ? Number(s.setupMinutes) : 0;
    if (!Number.isInteger(setup) || setup < 0 || setup > 1440) return translate('{sira}. adım: hazırlık süresi 0–1440 dakika olmalı.', { sira: i + 1 });
    out.push({ name, lineId: s.lineId || null, minutes: m, setupMinutes: setup });
  }
  return out;
}

/** İki adım listesi aynı mı (sürüm önerisinde adımlar değişmediyse gönderilmez). */
export function sameSteps(a: readonly StepOut[], b: readonly Pick<RecipeStep, 'name' | 'lineId' | 'minutes' | 'setupMinutes'>[]): boolean {
  return a.length === b.length && a.every((s, i) => s.name === b[i].name && (s.lineId ?? null) === (b[i].lineId ?? null) && s.minutes === b[i].minutes && s.setupMinutes === b[i].setupMinutes);
}

/** Bir seferin toplam rota süresi (hazırlık dahil). */
export function stepsTotal(steps: readonly { minutes: number; setupMinutes: number }[]): number {
  return steps.reduce((t, s) => t + s.minutes + s.setupMinutes, 0);
}

/** Salt okunur adım listesi. */
export function StepsList({ steps, label = translate('Üretim adımları') }: { steps: readonly RecipeStep[]; label?: string }) {
  if (!steps.length) return <Typography variant="body2" color="text.secondary">{translate('Adım tanımlanmamış; kapasite seferlik süreyle hesaplanır.')}</Typography>;
  return (
    <Stack component="ol" spacing={0.25} sx={{ m: 0, pl: 2.5 }} aria-label={label}>
      {steps.map((s) => (
        <Typography component="li" variant="body2" key={s.stepNo}>
          {s.name} · {fmtMinutes(s.minutes)}
          {s.setupMinutes ? translate(' + {fmtMinutes} hazırlık', { fmtMinutes: fmtMinutes(s.setupMinutes) }) : ''}
          {s.lineName ? ` · ${s.lineName}` : translate(' · iş emrinin hattı')}
        </Typography>
      ))}
    </Stack>
  );
}

/** Adım düzenleyicisi: ad, hat (boş: iş emrinin hattı), sefer başına süre, hazırlık. */
export function StepsEditor({ steps, onChange, lines }: { steps: StepDraft[]; onChange(steps: StepDraft[]): void; lines: ProductionLine[] }) {
  const set = (i: number, patch: Partial<StepDraft>) => onChange(steps.map((s, j) => (j === i ? { ...s, ...patch } : s)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= steps.length) return;
    const next = [...steps];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 5);
  return (
    <Stack spacing={1} role="group" aria-label={translate('Rota adımları')}>
      {steps.length === 0 && <Typography variant="body2" color="text.secondary">{translate('Adım yok. Adımsız reçetede kapasite seferlik süreyle hesaplanır.')}</Typography>}
      {steps.map((s, i) => (
        <Box key={s.key} sx={{ display: 'grid', gap: 1, alignItems: 'center', gridTemplateColumns: { xs: '1fr 1fr', sm: 'auto 2fr 2fr 1fr 1fr auto' } }} role="group" aria-label={translate('{sira}. adım', { sira: i + 1 })}>
          <Typography variant="body2" sx={{ ...numCell, gridColumn: { xs: '1 / -1', sm: 'auto' } }}>
            {i + 1}.
          </Typography>
          <TextField size="small" label={translate('Adım')} value={s.name} onChange={(e) => set(i, { name: e.target.value })} slotProps={{ htmlInput: { maxLength: 60 } }} />
          <TextField select size="small" label={translate('Hat')} value={s.lineId} onChange={(e) => set(i, { lineId: e.target.value })}>
            <MenuItem value="">{translate('İş emrinin hattı')}</MenuItem>
            {lines
              .filter((l) => !l.archived || l.id === s.lineId)
              .map((l) => (
                <MenuItem key={l.id} value={l.id}>
                  {l.name} ({l.branch.name})
                </MenuItem>
              ))}
          </TextField>
          <TextField size="small" label={translate('Sefer (dk)')} value={s.minutes} onChange={(e) => set(i, { minutes: digits(e.target.value) })} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
          <TextField size="small" label={translate('Hazırlık (dk)')} value={s.setupMinutes} onChange={(e) => set(i, { setupMinutes: digits(e.target.value) })} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
          <Stack direction="row">
            <Button size="small" onClick={() => move(i, -1)} disabled={i === 0} aria-label={translate('{sira}. adımı yukarı al', { sira: i + 1 })} sx={{ minWidth: 32 }}>
              ↑
            </Button>
            <Button size="small" onClick={() => move(i, 1)} disabled={i === steps.length - 1} aria-label={translate('{sira}. adımı aşağı al', { sira: i + 1 })} sx={{ minWidth: 32 }}>
              ↓
            </Button>
            <IconButton size="small" onClick={() => onChange(steps.filter((_, j) => j !== i))} aria-label={translate('{sira}. adımı sil', { sira: i + 1 })}>
              <DeleteOutlineIcon fontSize="small" />
            </IconButton>
          </Stack>
        </Box>
      ))}
      <Box>
        <Button size="small" startIcon={<AddIcon />} onClick={() => onChange([...steps, newStep()])} disabled={steps.length >= 30}>
          {translate('Adım ekle')}
        </Button>
      </Box>
    </Stack>
  );
}
