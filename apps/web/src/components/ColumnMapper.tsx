/**
 * İçe aktarmada sütun eşleme seçicisi (ürün, stok ve cari ekranları için ortak).
 * Dosya tarayıcıda okunur; başlıklar önce adından tahmin edilir, kişi her alan
 * için dosyadaki sütunu seçer ya da değiştirir. Her alanın yanında dosyanın ilk
 * dolu satırındaki örnek değer görünür.
 *
 * Kardo'daki alan seçiminden (`select_excel_fields`) fazlası: aynı başlık düzeniyle
 * gelen dosyada son eşleme bu tarayıcıda hatırlanır ve kendiliğinden uygulanır
 * (`rememberedMapping`); hangi alanların eşlemeden geldiği gösterilir.
 */
import { Alert, Box, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { t } from '../i18n';

export type MapCell = string | number | null;
/** Alan anahtarı → dosyadaki sütun sırası (0'dan). */
export type ColumnMapping = Record<string, number | undefined>;

export interface MapField {
  key: string;
  label: string;
  required?: boolean;
  /** Alanın kısa açıklaması (ör. "adet ya da kg"). */
  hint?: string;
}

const STORE_PREFIX = 'ik.columnMap.';
const norm = (v: unknown) => String(v ?? '').trim().toLocaleLowerCase('tr').replace(/\s+/g, ' ');
/** Başlık düzeninin imzası: aynı başlıklar aynı sırada. */
export const headerSignature = (headers: MapCell[]) => headers.map(norm).join('|');

function storage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Bu tarayıcıda aynı başlık düzeni için saklanan eşleme; geçersiz sütunlar atılır. */
export function rememberedMapping(kind: string, headers: MapCell[], fields: MapField[]): ColumnMapping | null {
  const raw = storage()?.getItem(STORE_PREFIX + kind);
  if (!raw) return null;
  try {
    const saved = JSON.parse(raw) as { signature: string; mapping: Record<string, number> };
    if (saved.signature !== headerSignature(headers)) return null;
    const out: ColumnMapping = {};
    for (const f of fields) {
      const i = saved.mapping[f.key];
      if (Number.isInteger(i) && i >= 0 && i < headers.length) out[f.key] = i;
    }
    return out;
  } catch {
    return null;
  }
}

export function rememberMapping(kind: string, headers: MapCell[], mapping: ColumnMapping) {
  const clean = Object.fromEntries(Object.entries(mapping).filter(([, v]) => v !== undefined));
  try {
    storage()?.setItem(STORE_PREFIX + kind, JSON.stringify({ signature: headerSignature(headers), mapping: clean }));
  } catch {
    /* tarayıcı saklamaya izin vermiyorsa eşleme yalnız bu seferlik kalır */
  }
}

/** Eksik zorunlu alanların adları. */
export function missingRequired(fields: MapField[], mapping: ColumnMapping): string[] {
  return fields.filter((f) => f.required && mapping[f.key] === undefined).map((f) => f.label);
}

/** Aynı sütun iki alana seçilmişse o alanların adları. */
export function duplicateColumns(fields: MapField[], mapping: ColumnMapping): string[] {
  const seen = new Map<number, string>();
  const out: string[] = [];
  for (const f of fields) {
    const i = mapping[f.key];
    if (i === undefined) continue;
    const prev = seen.get(i);
    if (prev) out.push(t('{ilk} ve {son}', { ilk: prev, son: f.label }));
    else seen.set(i, f.label);
  }
  return out;
}

/** İlk dolu veri satırı (örnek değerler için). */
export function sampleRow(table: MapCell[][]): MapCell[] {
  return table.slice(1).find((r) => r.some((c) => c !== null && String(c).trim() !== '')) ?? [];
}

/** Eşlemeye göre tablo → alan anahtarlı satırlar (boş satırlar atlanır). */
export function mappedRows(table: MapCell[][], mapping: ColumnMapping): { row: number; values: Record<string, MapCell> }[] {
  const out: { row: number; values: Record<string, MapCell> }[] = [];
  table.slice(1).forEach((r, idx) => {
    if (!r.some((c) => c !== null && String(c).trim() !== '')) return;
    const values: Record<string, MapCell> = {};
    for (const [key, i] of Object.entries(mapping)) if (i !== undefined) values[key] = r[i] ?? null;
    out.push({ row: idx + 2, values });
  });
  return out;
}

export function ColumnMapper({ headers, sample, fields, mapping, onChange, remembered, onReset }: {
  headers: MapCell[];
  sample?: MapCell[];
  fields: MapField[];
  mapping: ColumnMapping;
  onChange(next: ColumnMapping): void;
  /** Eşleme bu tarayıcıda hatırlanandan geldiyse true. */
  remembered?: boolean;
  /** "Başlıklardan yeniden tahmin et" düğmesi. */
  onReset?(): void;
}) {
  const missing = missingRequired(fields, mapping);
  const duplicates = duplicateColumns(fields, mapping);
  const label = (i: number) => {
    const h = headers[i];
    return h === null || String(h).trim() === '' ? t('{v}. sütun (başlıksız)', { v: i + 1 }) : `${i + 1}. ${String(h).trim()}`;
  };
  return (
    <Box component="fieldset" aria-label={t('Sütun eşleme')} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5, m: 0, minWidth: 0 }}>
      <Typography component="legend" variant="subtitle2" sx={{ px: 0.5 }}>
        {t('Sütun eşleme')}
      </Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {t('Her alan için dosyadaki sütunu seçin. Başlıklar adından tahmin edildi; yanlışsa değiştirin.')}
        {' '}{remembered ? t('Bu başlık düzeni için son kullandığınız eşleme uygulandı.') : t('Seçiminiz aynı düzendeki sonraki dosyalar için bu tarayıcıda hatırlanır.')}
      </Typography>
      <Box sx={{ display: 'grid', gap: 1.25, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, minmax(0, 1fr))' } }}>
        {fields.map((f) => {
          const i = mapping[f.key];
          const example = i !== undefined ? sample?.[i] : undefined;
          return (
            <TextField
              key={f.key}
              select
              size="small"
              label={f.required ? `${f.label} *` : f.label}
              value={i === undefined ? '' : String(i)}
              error={!!f.required && i === undefined}
              helperText={i !== undefined && example !== undefined && example !== null && String(example).trim() ? t('Örnek: {slice}', { slice: String(example).slice(0, 40) }) : f.hint ?? (f.required ? t('Zorunlu') : t('İsteğe bağlı'))}
              onChange={(e) => onChange({ ...mapping, [f.key]: e.target.value === '' ? undefined : Number(e.target.value) })}
            >
              <MenuItem value="">
                <em>{t('Kullanma')}</em>
              </MenuItem>
              {headers.map((_, idx) => (
                <MenuItem key={idx} value={String(idx)}>
                  {label(idx)}
                </MenuItem>
              ))}
            </TextField>
          );
        })}
      </Box>
      <Stack spacing={1} sx={{ mt: 1 }}>
        {missing.length > 0 && <Alert severity="warning">{t('Zorunlu alan seçilmedi: {alanlar}.', { alanlar: missing.join(', ') })}</Alert>}
        {duplicates.length > 0 && <Alert severity="warning">{t('Aynı sütun iki alana seçildi: {alanlar}.', { alanlar: duplicates.join('; ') })}</Alert>}
        {onReset && (
          <Box>
            <Button size="small" onClick={onReset}>
              {t('Başlıklardan yeniden tahmin et')}
            </Button>
          </Box>
        )}
      </Stack>
    </Box>
  );
}
