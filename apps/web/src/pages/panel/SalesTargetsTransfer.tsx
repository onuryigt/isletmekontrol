/**
 * Ciro hedeflerini Excel'e aktarma ve Excel'den içe aktarma. Dışa aktarılan
 * dosyanın ikinci sayfası son 4 haftanın gerçekleşen ortalamasını verir;
 * dosya düzenlenip aynen geri yüklenebilir. İçe aktarma önce önizleme
 * gösterir (yeni, değişen, aynı, hatalı satır); hatalı satır varsa uygulanmaz.
 */
import DownloadIcon from '@mui/icons-material/Download';
import UploadFileIcon from '@mui/icons-material/UploadFile';
import { Alert, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Table, TableBody, TableCell, TableHead, TableRow, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { ErrorAlert } from '../../components/common';
import { ResponsiveTable } from '../../components/ResponsiveTable';
import { saveBlob } from '../../lib/download';
import { fmtMoney } from '../../lib/format';
import { useSession } from '../../lib/session';
import { readSheetFile, type Table as SheetTable } from '../../lib/sheet';

const DAYS = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];

export interface TargetImportRow {
  row: number;
  branchId: string | null;
  branchName: string | null;
  status: 'NEW' | 'CHANGED' | 'SAME' | 'ERROR';
  error?: string;
  dailyAmounts?: number[];
  alertThresholdPct?: number;
  before?: { dailyAmounts: number[]; alertThresholdPct: number } | null;
}
export interface TargetImportResult {
  applied: boolean;
  summary: { created: number; changed: number; same: number; errors: number };
  rows: TargetImportRow[];
}

const STATUS: Record<TargetImportRow['status'], { label: string; color: 'success' | 'info' | 'default' | 'error' }> = {
  NEW: { label: 'Yeni', color: 'success' },
  CHANGED: { label: 'Değişecek', color: 'info' },
  SAME: { label: 'Aynı', color: 'default' },
  ERROR: { label: 'Hatalı', color: 'error' },
};

/** "Pzt 12.000 ₺ → 14.000 ₺" biçiminde değişen günler. */
export function changeText(r: TargetImportRow): string {
  if (r.status === 'ERROR') return r.error ?? 'Hatalı satır';
  if (!r.dailyAmounts) return '';
  const before = r.before?.dailyAmounts;
  const days = r.dailyAmounts
    .map((v, i) => (before && before[i] === v ? null : `${DAYS[i]} ${before ? `${fmtMoney(before[i])} → ` : ''}${fmtMoney(v)}`))
    .filter(Boolean);
  const pct = r.before && r.before.alertThresholdPct !== r.alertThresholdPct ? [`eşik %${r.before.alertThresholdPct} → %${r.alertThresholdPct}`] : [];
  const out = [...days, ...pct];
  return out.length ? out.join(' · ') : 'Değişiklik yok';
}

export function SalesTargetsTransfer({ canManage }: { canManage: boolean }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<{ name: string; table: SheetTable } | null>(null);
  const [preview, setPreview] = useState<TargetImportResult | null>(null);
  const [done, setDone] = useState<TargetImportResult['summary'] | null>(null);

  const download = async () => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.download('/sales-targets/export', 'ciro-hedefleri.xlsx');
      saveBlob(out.blob, out.filename);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const pick = async (f: File) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const table = await readSheetFile(f);
      setFile({ name: f.name, table });
      setPreview(await api.post<TargetImportResult>('/sales-targets/import', { rows: table, dryRun: true, fileName: f.name }));
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const apply = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post<TargetImportResult>('/sales-targets/import', { rows: file.table, fileName: file.name });
      setDone(r.summary);
      setPreview(null);
      setFile(null);
      await qc.invalidateQueries({ queryKey: ['sales-targets'] });
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const label = 'İçe aktarma önizlemesi';
  return (
    <>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" data-tour="ciro-hedef-aktar">
        <Button size="small" startIcon={<DownloadIcon />} onClick={download} disabled={busy}>
          Excel'e aktar
        </Button>
        {canManage && (
          <Button size="small" component="label" startIcon={<UploadFileIcon />} disabled={busy}>
            Excel'den yükle
            <input
              hidden
              type="file"
              accept=".xlsx,.csv,.txt"
              aria-label="Ciro hedefi dosyası"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void pick(f);
              }}
            />
          </Button>
        )}
      </Stack>
      <ErrorAlert error={error} />
      {done && (
        <Alert severity="success" onClose={() => setDone(null)} sx={{ mt: 1 }}>
          Hedefler güncellendi: {done.created} yeni, {done.changed} değişen, {done.same} aynı.
        </Alert>
      )}
      {preview && file && (
        <Dialog open fullWidth maxWidth="md" onClose={() => setPreview(null)}>
          <DialogTitle>Ciro hedeflerini içe aktar</DialogTitle>
          <DialogContent>
            <Typography sx={{ mb: 1.5 }}>
              <b>{file.name}</b>: {preview.summary.created} yeni, {preview.summary.changed} değişecek, {preview.summary.same} aynı, {preview.summary.errors} hatalı satır.
            </Typography>
            {preview.summary.errors > 0 && (
              <Alert severity="warning" sx={{ mb: 1.5 }}>
                Hatalı satırlar düzeltilmeden hiçbir hedef değişmez. Dosyayı düzeltip yeniden yükleyin.
              </Alert>
            )}
            <ResponsiveTable
              label={label}
              rows={preview.rows}
              rowKey={(r) => String(r.row)}
              card={(r) => ({
                title: r.branchName ?? `Satır ${r.row}`,
                badge: <Chip size="small" label={STATUS[r.status].label} color={STATUS[r.status].color} />,
                fields: [
                  { label: 'Satır', value: r.row },
                  { label: r.status === 'ERROR' ? 'Hata' : 'Değişiklik', value: changeText(r) },
                ],
              })}
            >
              <Table size="small" aria-label={label}>
                <TableHead>
                  <TableRow>
                    <TableCell>Satır</TableCell>
                    <TableCell>Şube</TableCell>
                    <TableCell>Durum</TableCell>
                    <TableCell>Değişiklik</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {preview.rows.map((r) => (
                    <TableRow key={r.row}>
                      <TableCell>{r.row}</TableCell>
                      <TableCell>{r.branchName ?? '–'}</TableCell>
                      <TableCell>
                        <Chip size="small" label={STATUS[r.status].label} color={STATUS[r.status].color} />
                      </TableCell>
                      <TableCell>{changeText(r)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ResponsiveTable>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setPreview(null)}>Vazgeç</Button>
            <Button
              variant="contained"
              onClick={apply}
              disabled={busy || preview.summary.errors > 0 || preview.summary.created + preview.summary.changed === 0}
            >
              Uygula
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
