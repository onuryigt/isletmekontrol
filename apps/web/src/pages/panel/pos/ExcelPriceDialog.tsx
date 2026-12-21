/**
 * POS-1b Excel ile fiyat: fiyat listesini (xlsx/csv) indir, düzenlenmiş
 * dosyayı tarayıcıda oku, başlıkları eşle, önce ön izle (dryRun), sonra uygula.
 * Dosyanın kendisi sunucuya gitmez; yalnız okunan satırlar gönderilir.
 * Ayrıca: Excel'den yeni ürün içe aktarma ve tam katalog dışa aktarımı
 * (`ProductImportStep.tsx`).
 */
import DownloadIcon from '@mui/icons-material/Download';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Autocomplete,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useRef, useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import { StatusBadge } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import { financeQs } from '../../../lib/finance';
import { fmtMoney } from '../../../lib/format';
import { type MenuAdmin, type PriceImportResult, taxLabel } from '../../../lib/pos';
import { categoryTree, localToIso, mappingProblem, mapPriceHeaders, PRICE_COLUMN_LABEL, type PriceColumn, type PriceImportRow, priceImportRows } from '../../../lib/posCatalog';
import { branchCells, branchChangeText, mapBranchHeaders } from '../../../lib/posMenuUstun';
import { POS_MENU_INVALIDATE } from '../../../lib/posPanel';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { readSheetFile, SheetError } from '../../../lib/sheet';
import { useNarrow } from './common';
import { CatalogExportStep, ProductImportStep } from './ProductImportStep';

type Status = PriceImportResult['rows'][number]['status'];
const STATUS_LABEL: Record<Status, string> = { change: 'Değişecek', same: 'Aynı', error: 'Hatalı', notFound: 'Bulunamadı' };
const MAX_ROWS = 5000;

type Mode = 'price' | 'import' | 'export';
const MODE_TITLE: Record<Mode, string> = { price: 'Excel ile fiyat', import: 'Excel ile ürün içe aktarma', export: 'Kataloğu dışa aktar' };

export function ExcelPriceDialog({ menu, onClose }: { menu: MenuAdmin; onClose(): void }) {
  const narrow = useNarrow();
  const { api } = useSession();
  const businessId = menu.business.id;
  const fileRef = useRef<HTMLInputElement>(null);
  const categories = [
    { id: '', label: 'Bütün kategoriler' },
    ...categoryTree(menu.categories.filter(c => !c.archived)).map(({ category, depth }) => ({
      id: category.id, label: (depth ? '↳ ' : '') + category.name,
    })),
  ];
  const [categoryId, setCategoryId] = useState('');
  const [downloading, setDownloading] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<unknown>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [readProblem, setReadProblem] = useState<string | null>(null);
  const [rows, setRows] = useState<PriceImportRow[] | null>(null);
  const [mapping, setMapping] = useState<Partial<Record<PriceColumn, number>>>({});
  const [preview, setPreview] = useState<PriceImportResult | null>(null);
  const [filter, setFilter] = useState<Status>('change');
  const [reason, setReason] = useState('');
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState('');
  const [applyProblem, setApplyProblem] = useState<string | null>(null);
  const [applied, setApplied] = useState<number | null>(null);
  const [drafted, setDrafted] = useState<number | null>(null);
  const [mode, setMode] = useState<Mode>('price');
  const [branchCols, setBranchCols] = useState<{ used: string[]; skipped: string[] }>({ used: [], skipped: [] });

  const run = useAccountMutation(
    (a, body: { dryRun: boolean; rows: PriceImportRow[]; priceReason?: string | null; effectiveFrom?: string | null }) => a.post<PriceImportResult>('/pos/menu/price-import', { businessId, ...body }),
    // D1b: son toplu değişiklik (geri alma çubuğu) da tazelenir.
    [...POS_MENU_INVALIDATE, 'pos-price-batch'],
  );

  const download = async (format: 'xlsx' | 'csv') => {
    setDownloading(format);
    setDownloadError(null);
    try {
      const out = await api.download(`/pos/menu/price-list${financeQs({ businessId, format, categoryId: categoryId || undefined })}`, `fiyat-listesi.${format}`);
      saveBlob(out.blob, out.filename);
    } catch (err) {
      setDownloadError(err);
    } finally {
      setDownloading(null);
    }
  };

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setFileName(file.name);
    setReadProblem(null);
    setRows(null);
    setPreview(null);
    setApplied(null);
    run.reset();
    setReading(true);
    try {
      const table = await readSheetFile(file, 'price');
      if (table.length < 2) throw new SheetError('Dosyada başlık satırından sonra satır yok.');
      const m = mapPriceHeaders(table[0]);
      setMapping(m);
      // M6: dışa aktarılan katalogdaki "<Şube> fiyatı (TL)" ve "<Şube> satışta" sütunları; yalnız yönetilen şubeler.
      const allCols = mapBranchHeaders(table[0], menu.branches);
      const cols = allCols.filter((c) => menu.branches.find((b) => b.id === c.branchId)?.editable);
      setBranchCols({ used: cols.map((c) => c.name), skipped: allCols.filter((c) => !cols.includes(c)).map((c) => c.name) });
      const problem = mappingProblem(m, cols.length);
      if (problem) throw new SheetError(problem);
      const r = priceImportRows(table, m).map((row) => (cols.length ? { ...row, branches: branchCells(table[row.row - 1], cols) } : row));
      if (!r.length) throw new SheetError('Dosyada dolu satır yok.');
      if (r.length > MAX_ROWS) throw new SheetError(`Dosyada ${r.length} satır var; bir seferde en çok ${MAX_ROWS} satır alınır.`);
      setRows(r);
    } catch (err) {
      setReadProblem(err instanceof SheetError ? err.message : 'Dosya okunamadı. Excel (.xlsx) ya da CSV dosyası seçin.');
    } finally {
      setReading(false);
    }
  };

  const previewRows = () => {
    if (!rows) return;
    run.mutate(
      { dryRun: true, rows },
      {
        onSuccess: (res) => {
          setPreview(res);
          setFilter(res.summary.changes ? 'change' : res.summary.errors ? 'error' : res.summary.notFound ? 'notFound' : 'same');
        },
      },
    );
  };

  const apply = () => {
    if (!rows) return;
    let iso: string | null = null;
    if (later) {
      iso = localToIso(when);
      if (!iso || new Date(iso).getTime() <= Date.now()) return setApplyProblem('Uygulama zamanı ileri bir tarih ve saat olmalı.');
    }
    setApplyProblem(null);
    run.mutate(
      { dryRun: false, rows, priceReason: reason.trim() || null, effectiveFrom: iso },
      {
        onSuccess: (res) => {
          setApplied(res.applied ?? res.summary.changes);
          setDrafted(res.priceDraft ? (res.drafted ?? 0) : null);
          setPreview(null);
          setRows(null);
        },
      },
    );
  };

  const shown = preview?.rows.filter((r) => r.status === filter) ?? [];
  const found = (Object.keys(PRICE_COLUMN_LABEL) as PriceColumn[]).filter((k) => mapping[k] !== undefined);

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth fullScreen={narrow} aria-labelledby="pos-excel-title">
      <DialogTitle id="pos-excel-title">{MODE_TITLE[mode]}</DialogTitle>
      <DialogContent>
        <Tabs value={mode} onChange={(_, v: Mode) => setMode(v)} aria-label="Excel işlemi" variant="scrollable" allowScrollButtonsMobile sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
          <Tab value="price" label="Fiyatları güncelle" />
          <Tab value="import" label="Yeni ürünleri içe al" />
          <Tab value="export" label="Kataloğu dışa aktar" />
        </Tabs>
        {mode === 'import' && <ProductImportStep businessId={businessId} />}
        {mode === 'export' && <CatalogExportStep businessId={businessId} />}
        {mode === 'price' && (<>
        <Typography fontWeight={600} sx={{ mb: 1 }}>
          1. Fiyat listesini indirin
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Excel dosyasında Katalog sayfası boş kategorilerle birlikte ağacı gösterir. Fiyatlar sayfasında Kimlik, Kategori, Ürün, Kod, Barkod, Birim, Fiyat (TL) ve KDV (%) sütunları olur. Fiyat ve KDV sütunlarını değiştirip geri yükleyin; Kimlik sütununa dokunmayın. "Kataloğu dışa aktar" dosyasını da buraya yükleyebilirsiniz: şube fiyatı ve "satışta" (Evet/Hayır) sütunları da okunur; boş şube fiyatı şubeye özel fiyatı kaldırır.
        </Typography>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }}>
          <Autocomplete
            size="small"
            options={categories}
            getOptionKey={c => c.id}
            value={categories.find(c => c.id === categoryId) ?? null}
            onChange={(_, c) => setCategoryId(c?.id ?? '')}
            noOptionsText="Kategori bulunamadı"
            renderInput={params => <TextField {...params} label="Kategori" placeholder="Kategori ara" />}
            sx={{ minWidth: 240 }}
          />
          <Button variant="outlined" startIcon={<DownloadIcon />} onClick={() => void download('xlsx')} disabled={!!downloading} sx={{ minHeight: 44 }}>
            Excel (.xlsx) indir
          </Button>
          <Button startIcon={<DownloadIcon />} onClick={() => void download('csv')} disabled={!!downloading} sx={{ minHeight: 44 }}>
            CSV indir
          </Button>
        </Stack>
        <Box sx={{ mt: 1 }}>
          <ErrorAlert error={downloadError} />
        </Box>

        <Divider sx={{ my: 2.5 }} />
        <Typography fontWeight={600} sx={{ mb: 1 }}>
          2. Düzenlenmiş dosyayı yükleyin (en çok 25 MB)
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          Ürünler sırasıyla Kimlik, Kod, Barkod (ek barkodlar dahil) ya da ürün adıyla bulunur. Önce ne değişeceği gösterilir; "Uygula"ya basmadan hiçbir şey değişmez.
        </Typography>
        <Stack
          role="group"
          aria-label="Fiyat dosyası bırakma alanı"
          direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap
          sx={{ border: '1px dashed', borderColor: 'divider', p: 2, borderRadius: 2 }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (reading || run.isPending) return;
            if (e.dataTransfer.files.length !== 1) return setReadProblem('Her seferinde bir fiyat dosyası bırakın.');
            void pick(e.dataTransfer.files[0]);
          }}
        >
          <Button variant="contained" startIcon={<UploadFileIcon />} onClick={() => fileRef.current?.click()} disabled={reading || run.isPending} sx={{ minHeight: 44 }}>
            Dosya seç
          </Button>
          <Typography variant="body2">{fileName || 'Excel ya da CSV dosyasını buraya bırakın.'}</Typography>
        </Stack>
        <input
          ref={fileRef}
          type="file"
          hidden
          accept=".xlsx,.csv,.txt,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          aria-label="Fiyat dosyası"
          onChange={(e) => {
            void pick(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <Box aria-live="polite" sx={{ mt: 1.5 }}>
          {(reading || (run.isPending && !preview)) && (
            <Typography variant="body2" role="status">
              Dosya okunuyor ve ürünler eşleniyor…
            </Typography>
          )}
          {rows && !preview && !run.isPending && <Button variant="contained" onClick={previewRows}>Devam et</Button>}
          {readProblem && <Alert severity="error">{readProblem}</Alert>}
          {found.length > 0 && !readProblem && (
            <Typography variant="body2" color="text.secondary">
              Tanınan sütunlar: {found.map((k) => PRICE_COLUMN_LABEL[k]).join(', ')}
              {branchCols.used.length > 0 && ` · şube sütunları: ${branchCols.used.join(', ')}`}
            </Typography>
          )}
          {branchCols.skipped.length > 0 && !readProblem && (
            <Typography variant="body2" color="text.secondary">
              Yönetmediğiniz şubelerin sütunları atlandı: {branchCols.skipped.join(', ')}.
            </Typography>
          )}
          {applied !== null && (
            <Alert severity="success" sx={{ mt: 1 }}>
              {drafted !== null
                ? `${drafted} fiyat açık taslağa eklendi; kasalara geçmesi için Fiyat versiyonları sayfasından yayınlayın.`
                : `${applied} satır uygulandı.`}
            </Alert>
          )}
          {preview?.priceDraft && (
            <Alert severity="info" sx={{ mt: 1 }}>
              Fiyat versiyonları açık: uygulanan fiyatlar önce taslağa yazılır, yayınlanınca bütün kasalara birlikte geçer.
            </Alert>
          )}
        </Box>
        <ErrorAlert error={run.error} />

        {preview && (
          <Box sx={{ mt: 2 }}>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap aria-label="Ön izleme özeti" sx={{ mb: 1 }}>
              <StatusBadge status="info" label={`${preview.summary.changes} değişecek`} />
              <StatusBadge status="ontrack" label={`${preview.summary.same} aynı`} />
              <StatusBadge status="critical" label={`${preview.summary.errors} hatalı`} />
              <StatusBadge status="behind" label={`${preview.summary.notFound} bulunamadı`} />
            </Stack>
            <Tabs value={filter} onChange={(_, v: Status) => setFilter(v)} aria-label="Ön izleme satırları" variant="scrollable" allowScrollButtonsMobile sx={{ mb: 1 }}>
              {(['change', 'same', 'error', 'notFound'] as Status[]).map((s) => (
                <Tab key={s} value={s} label={`${STATUS_LABEL[s]} (${preview.rows.filter((r) => r.status === s).length})`} />
              ))}
            </Tabs>
            {shown.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ py: 2 }}>
                Bu grupta satır yok.
              </Typography>
            ) : (
              <TableContainer sx={{ maxHeight: 360 }}>
                <Table size="small" stickyHeader aria-label={`${STATUS_LABEL[filter]} satırlar`}>
                  <TableHead>
                    <TableRow>
                      <TableCell>Satır</TableCell>
                      <TableCell>Ürün</TableCell>
                      <TableCell align="right">Fiyat</TableCell>
                      <TableCell align="right">KDV</TableCell>
                      <TableCell>Açıklama</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {shown.map((r) => (
                      <TableRow key={r.row}>
                        <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{r.row}</TableCell>
                        <TableCell>{r.name ?? '—'}</TableCell>
                        <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                          {priceCell(r.oldPrice, r.newPrice)}
                        </TableCell>
                        <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                          {taxCell(r.oldTaxRateBp, r.newTaxRateBp)}
                        </TableCell>
                        <TableCell>
                          {r.message ?? (r.status === 'change' || r.branchChanges?.length ? '' : STATUS_LABEL[r.status])}
                          {r.branchChanges?.map((b) => (
                            <Typography key={b.branchId} variant="body2" component="div" sx={{ whiteSpace: 'nowrap' }}>
                              {branchChangeText(b)}
                            </Typography>
                          ))}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
            {preview.summary.changes > 0 && (
              <Stack spacing={1.5} sx={{ mt: 2 }}>
                <TextField size="small" label="Fiyat değişikliğinin nedeni" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Örn. yeni fiyat listesi" slotProps={{ htmlInput: { maxLength: 200 } }} />
                <Box>
                  <FormControlLabel control={<Checkbox checked={later} onChange={(e) => setLater(e.target.checked)} />} label="Fiyatları şu tarihte uygula" />
                  {later && (
                    <TextField type="datetime-local" size="small" label="Uygulama zamanı" value={when} onChange={(e) => setWhen(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} sx={{ display: 'block', mt: 1 }} />
                  )}
                </Box>
                {preview.summary.errors + preview.summary.notFound > 0 && (
                  <Alert severity="warning">Hatalı ve bulunamayan satırlar atlanır; yalnız "Değişecek" satırlar uygulanır.</Alert>
                )}
                {applyProblem && <Alert severity="error">{applyProblem}</Alert>}
              </Stack>
            )}
          </Box>
        )}
        </>)}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Kapat</Button>
        {mode === 'price' && preview && (
          <Button variant="contained" onClick={apply} disabled={run.isPending || preview.summary.changes === 0}>
            {preview.summary.changes ? `Uygula (${preview.summary.changes} değişiklik)` : 'Uygulanacak değişiklik yok'}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function priceCell(oldP: number | null, newP: number | null) {
  if (oldP === null && newP === null) return '—';
  if (oldP === newP || newP === null) return fmtMoney(oldP!);
  return `${oldP !== null ? fmtMoney(oldP) : '—'} → ${fmtMoney(newP)}`;
}

function taxCell(oldT: number | null, newT: number | null) {
  if (oldT === null && newT === null) return '—';
  if (oldT === newT || newT === null) return taxLabel(oldT!);
  return `${oldT !== null ? taxLabel(oldT) : '—'} → ${taxLabel(newT)}`;
}
