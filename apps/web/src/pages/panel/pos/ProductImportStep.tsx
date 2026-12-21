/**
 * Excel ile yeni ürün içe aktarma ve tam katalog dışa aktarımı ("Excel ile
 * fiyat" penceresinin sekmeleri). Dosya tarayıcıda okunur; önce ön izleme,
 * sonra içe alma. Var olan ürünler atlanır; fiyatlarını değiştirmek için
 * "Fiyatları güncelle" sekmesi kullanılır.
 */
import DownloadIcon from '@mui/icons-material/Download';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  Typography,
} from '@mui/material';
import { useMemo, useRef, useState } from 'react';

import { ColumnMapper, duplicateColumns, missingRequired, rememberedMapping, rememberMapping, sampleRow, type MapField } from '../../../components/ColumnMapper';
import { ErrorAlert } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import { financeQs } from '../../../lib/finance';
import { fmtMoney } from '../../../lib/format';
import { taxLabel } from '../../../lib/pos';
import { POS_MENU_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { readSheetFile, SheetError, type Table as SheetTable } from '../../../lib/sheet';
import {
  mapProductHeaders,
  PRODUCT_COLUMN_LABEL,
  type ProductColumn,
  type ProductImportResult,
  type ProductImportRow,
  type ProductMapping,
  productImportRows,
  productMappingProblem,
  SAMPLE_CSV,
} from './productImport';

type Status = ProductImportResult['rows'][number]['status'];
const STATUS_LABEL: Record<Status, string> = { create: 'Eklenecek', exists: 'Zaten var', error: 'Hatalı' };
const MAX_ROWS = 5000;

/** Eşleme seçicisinin alanları (sırası dosya şablonuyla aynı). */
const MAP_FIELDS: MapField[] = (Object.keys(PRODUCT_COLUMN_LABEL) as ProductColumn[]).map((key) => ({
  key,
  label: PRODUCT_COLUMN_LABEL[key],
  required: key === 'name' || key === 'price' || key === 'category',
  ...(key === 'unit' ? { hint: 'adet ya da kg' } : key === 'tax' ? { hint: 'Boşsa %10' } : {}),
}));

export function ProductImportStep({ businessId }: { businessId: string }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readProblem, setReadProblem] = useState<string | null>(null);
  const [table, setTable] = useState<SheetTable | null>(null);
  const [mapping, setMapping] = useState<ProductMapping>({});
  const [remembered, setRemembered] = useState(false);
  const mapProblem = table ? (missingRequired(MAP_FIELDS, mapping).length ? productMappingProblem(mapping) : duplicateColumns(MAP_FIELDS, mapping).length ? 'Aynı sütun iki alana seçildi.' : null) : null;
  const rows = useMemo(() => (table && !mapProblem ? productImportRows(table, mapping) : null), [table, mapping, mapProblem]);
  const rowProblem = rows && !rows.length ? 'Dosyada dolu satır yok.' : rows && rows.length > MAX_ROWS ? `Dosyada ${rows.length} satır var; bir seferde en çok ${MAX_ROWS} satır alınır.` : null;
  const [preview, setPreview] = useState<ProductImportResult | null>(null);
  const [filter, setFilter] = useState<Status>('create');
  const [done, setDone] = useState<ProductImportResult | null>(null);

  const run = useAccountMutation(
    (a, body: { dryRun: boolean; rows: ProductImportRow[] }) => a.post<ProductImportResult>('/pos/menu/items-import', { businessId, ...body }),
    POS_MENU_INVALIDATE,
  );

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setReadProblem(null);
    setTable(null);
    setPreview(null);
    setDone(null);
    run.reset();
    setReading(true);
    try {
      const table = await readSheetFile(file, 'price');
      if (table.length < 2) throw new SheetError('Dosyada başlık satırından sonra satır yok.');
      const saved = rememberedMapping('pos-products', table[0], MAP_FIELDS);
      setRemembered(!!saved);
      setMapping((saved as ProductMapping | null) ?? mapProductHeaders(table[0]));
      setTable(table);
    } catch (err) {
      setReadProblem(err instanceof SheetError ? err.message : 'Dosya okunamadı. Excel (.xlsx) ya da CSV dosyası seçin.');
    } finally {
      setReading(false);
    }
  };

  const previewRows = () => {
    if (!rows || rowProblem) return;
    if (table) rememberMapping('pos-products', table[0], mapping);
    run.mutate(
      { dryRun: true, rows },
      {
        onSuccess: (res) => {
          setPreview(res);
          setFilter(res.summary.create ? 'create' : res.summary.errors ? 'error' : 'exists');
        },
      },
    );
  };

  const apply = () => {
    if (!rows) return;
    run.mutate(
      { dryRun: false, rows },
      {
        onSuccess: (res) => {
          setDone(res);
          setPreview(null);
          setTable(null);
        },
      },
    );
  };

  const shown = preview?.rows.filter((r) => r.status === filter) ?? [];
  const found = (Object.keys(PRODUCT_COLUMN_LABEL) as ProductColumn[]).filter((k) => mapping[k] !== undefined);

  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Katalogda olmayan ürünleri Excel ya da CSV dosyasından ekleyin. Zorunlu sütunlar: Kategori, Ürün ve Fiyat (TL). İsteğe bağlı: Alt kategori, Kod, Barkod, Ek barkodlar, Birim (adet ya da kg) ve KDV (%; boşsa %10). Kategori adıyla bulunur; yoksa oluşturulur. Katalogda zaten olan ürünler atlanır.
      </Typography>
      <Button
        size="small"
        startIcon={<DownloadIcon />}
        onClick={() => saveBlob(new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8' }), 'urun-ice-aktarma-ornegi.csv')}
        sx={{ mb: 1.5, minHeight: 44 }}
      >
        Örnek dosyayı indir
      </Button>
      <Stack
        role="group"
        aria-label="Ürün dosyası bırakma alanı"
        direction="row"
        spacing={1.5}
        alignItems="center"
        flexWrap="wrap"
        useFlexGap
        sx={{ border: '1px dashed', borderColor: 'divider', p: 2, borderRadius: 2 }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (reading || run.isPending) return;
          if (e.dataTransfer.files.length !== 1) return setReadProblem('Her seferinde bir ürün dosyası bırakın.');
          void pick(e.dataTransfer.files[0]);
        }}
      >
        <Button variant="contained" startIcon={<UploadFileIcon />} onClick={() => fileRef.current?.click()} disabled={reading || run.isPending} sx={{ minHeight: 44 }}>
          Dosya seç
        </Button>
        <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>
          {fileName || 'Excel ya da CSV dosyasını buraya bırakın (en çok 25 MB).'}
        </Typography>
      </Stack>
      <input
        ref={fileRef}
        type="file"
        hidden
        accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
        aria-label="Ürün dosyası"
        onChange={(e) => {
          void pick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <Box aria-live="polite" sx={{ mt: 1.5 }}>
        {(reading || (run.isPending && !preview)) && (
          <Typography variant="body2" role="status">
            {reading ? 'Dosya okunuyor…' : 'Satırlar denetleniyor…'}
          </Typography>
        )}
        {table && !preview && (
          <Box sx={{ my: 1.5 }}>
            <ColumnMapper
              headers={table[0]}
              sample={sampleRow(table)}
              fields={MAP_FIELDS}
              mapping={mapping}
              remembered={remembered}
              onChange={(m) => {
                setRemembered(false);
                setMapping(m as ProductMapping);
              }}
              onReset={() => {
                setRemembered(false);
                setMapping(mapProductHeaders(table[0]));
              }}
            />
          </Box>
        )}
        {rowProblem && <Alert severity="error">{rowProblem}</Alert>}
        {rows && !rowProblem && !preview && !run.isPending && (
          <Button variant="contained" onClick={previewRows} sx={{ minHeight: 44 }}>
            Ön izle ({rows.length} satır)
          </Button>
        )}
        {readProblem && <Alert severity="error">{readProblem}</Alert>}
        {found.length > 0 && !readProblem && (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Tanınan sütunlar: {found.map((k) => PRODUCT_COLUMN_LABEL[k]).join(', ')}
          </Typography>
        )}
        {done && (
          <Alert severity="success" sx={{ mt: 1 }}>
            {done.created} ürün eklendi
            {done.categoriesCreated ? `, ${done.categoriesCreated} kategori oluşturuldu` : ''}
            {done.summary.exists ? `; ${done.summary.exists} ürün zaten vardı` : ''}
            {done.summary.errors ? `; ${done.summary.errors} hatalı satır atlandı` : ''}.
          </Alert>
        )}
      </Box>
      <ErrorAlert error={run.error} />

      {preview && (
        <Box sx={{ mt: 2 }}>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap aria-label="İçe aktarma özeti" sx={{ mb: 1 }}>
            <StatusBadge status="info" label={`${preview.summary.create} eklenecek`} />
            <StatusBadge status="ontrack" label={`${preview.summary.exists} zaten var`} />
            <StatusBadge status="critical" label={`${preview.summary.errors} hatalı`} />
          </Stack>
          {preview.newCategories.length > 0 && (
            <Alert severity="info" sx={{ mb: 1 }}>
              Oluşturulacak kategoriler: {preview.newCategories.map((c) => (c.parent ? `${c.parent} › ${c.name}` : c.name)).join(', ')}
            </Alert>
          )}
          <Tabs value={filter} onChange={(_, v: Status) => setFilter(v)} aria-label="İçe aktarma satırları" variant="scrollable" allowScrollButtonsMobile sx={{ mb: 1 }}>
            {(['create', 'exists', 'error'] as Status[]).map((s) => (
              <Tab key={s} value={s} label={`${STATUS_LABEL[s]} (${preview.rows.filter((r) => r.status === s).length})`} />
            ))}
          </Tabs>
          {shown.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
              Bu grupta satır yok.
            </Typography>
          ) : (
            <TableContainer sx={{ maxHeight: 360 }}>
              <Table size="small" stickyHeader aria-label={`${STATUS_LABEL[filter]} ürün satırları`}>
                <TableHead>
                  <TableRow>
                    <TableCell>Satır</TableCell>
                    <TableCell>Ürün</TableCell>
                    <TableCell>Kategori</TableCell>
                    <TableCell align="right">Fiyat</TableCell>
                    <TableCell>{filter === 'create' ? 'KDV' : 'Açıklama'}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {shown.map((r) => (
                    <TableRow key={r.row}>
                      <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.row}</TableCell>
                      <TableCell>
                        {r.name ?? '—'}
                        {r.unit === 'KG' ? ' (kg)' : ''}
                      </TableCell>
                      <TableCell>
                        {r.category ?? '—'}
                        {r.newCategory ? ' · yeni' : ''}
                      </TableCell>
                      <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        {r.price === null ? '—' : fmtMoney(r.price)}
                      </TableCell>
                      <TableCell>{filter === 'create' ? (r.taxRateBp === null ? '—' : taxLabel(r.taxRateBp)) : (r.message ?? '')}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}
          {preview.summary.errors > 0 && preview.summary.create > 0 && (
            <Alert severity="warning" sx={{ mt: 1.5 }}>
              Hatalı satırlar atlanır; yalnız "Eklenecek" satırlar içe alınır.
            </Alert>
          )}
          <Stack direction="row" justifyContent="flex-end" sx={{ mt: 1.5 }}>
            <Button variant="contained" onClick={apply} disabled={run.isPending || preview.summary.create === 0} sx={{ minHeight: 44 }}>
              {preview.summary.create ? `İçe al (${preview.summary.create} ürün)` : 'Eklenecek ürün yok'}
            </Button>
          </Stack>
        </Box>
      )}
    </Box>
  );
}

export function CatalogExportStep({ businessId }: { businessId: string }) {
  const { api } = useSession();
  const [archived, setArchived] = useState(false);
  const [busy, setBusy] = useState<'xlsx' | 'csv' | null>(null);
  const [error, setError] = useState<unknown>(null);

  const download = async (format: 'xlsx' | 'csv') => {
    setBusy(format);
    setError(null);
    try {
      const out = await api.download(`/pos/menu/export${financeQs({ businessId, format, includeArchived: archived ? 'true' : undefined })}`, `katalog.${format}`);
      saveBlob(out.blob, out.filename);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Box>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
        Bütün katalog tek dosyada: kategori ve alt kategori, ürün, kod, barkodlar, birim, fiyat, KDV, satış durumu, satış ekranında görünürlük, arşiv durumu, seçim grupları, şube fiyatları ve paket gibi kanal fiyatları. Excel dosyasında ayrıca Kategoriler ve Seçim grupları sayfaları olur; CSV yalnız ürünleri içerir. Dosya "Yeni ürünleri içe al" ile başka bir işletmeye aktarılabilir.
      </Typography>
      <FormControlLabel control={<Checkbox checked={archived} onChange={(e) => setArchived(e.target.checked)} />} label="Arşivdeki ürün ve kategorileri de ekle" />
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} sx={{ mt: 1 }}>
        <Button variant="contained" startIcon={<DownloadIcon />} onClick={() => void download('xlsx')} disabled={!!busy} sx={{ minHeight: 44 }}>
          {busy === 'xlsx' ? 'Hazırlanıyor…' : "Kataloğu Excel'e aktar"}
        </Button>
        <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => void download('csv')} disabled={!!busy} sx={{ minHeight: 44 }}>
          {busy === 'csv' ? 'Hazırlanıyor…' : 'CSV olarak indir'}
        </Button>
      </Stack>
      <Box sx={{ mt: 1 }}>
        <ErrorAlert error={error} />
      </Box>
    </Box>
  );
}
