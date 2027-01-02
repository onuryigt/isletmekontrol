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
import type { BranchSalesTarget } from '../../api/types';
import { fmtMoney } from '../../lib/format';
import { useSession } from '../../lib/session';
import { readSheetFile, type Table as SheetTable } from '../../lib/sheet';
import { t, tx } from '../../i18n';

const DAYS = [tx('Pzt'), tx('Sal'), tx('Çar'), tx('Per'), tx('Cum'), tx('Cmt'), tx('Paz')];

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
  NEW: { label: tx('Yeni'), color: 'success' },
  CHANGED: { label: tx('Değişecek'), color: 'info' },
  SAME: { label: tx('Aynı'), color: 'default' },
  ERROR: { label: tx('Hatalı'), color: 'error' },
};

/** "Pzt 12.000 ₺ → 14.000 ₺" biçiminde değişen günler. */
export function changeText(r: TargetImportRow, currency?: string): string {
  if (r.status === 'ERROR') return r.error ?? t('Hatalı satır');
  if (!r.dailyAmounts) return '';
  const before = r.before?.dailyAmounts;
  const days = r.dailyAmounts
    .map((v, i) => (before && before[i] === v ? null : `${t(DAYS[i])} ${before ? `${fmtMoney(before[i], currency)} → ` : ''}${fmtMoney(v, currency)}`))
    .filter(Boolean);
  const pct = r.before && r.before.alertThresholdPct !== r.alertThresholdPct ? [t('eşik %{once} → %{sonra}', { once: String(r.before.alertThresholdPct), sonra: String(r.alertThresholdPct) })] : [];
  const out = [...days, ...pct];
  return out.length ? out.join(' · ') : t('Değişiklik yok');
}

export function SalesTargetsTransfer({ canManage, targets = [] }: { canManage: boolean; targets?: Pick<BranchSalesTarget, 'branchId' | 'currency'>[] }) {
  const change = (r: TargetImportRow) => changeText(r, targets.find((x) => x.branchId === r.branchId)?.currency);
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

  const label = t('İçe aktarma önizlemesi');
  return (
    <>
      <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" data-tour="ciro-hedef-aktar">
        <Button size="small" startIcon={<DownloadIcon />} onClick={download} disabled={busy}>
          {t('Excel\'e aktar')}
        </Button>
        {canManage && (
          <Button size="small" component="label" startIcon={<UploadFileIcon />} disabled={busy}>
            {t('Excel\'den yükle')}
            <input
              hidden
              type="file"
              accept=".xlsx,.csv,.txt"
              aria-label={t('Ciro hedefi dosyası')}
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
          {t('Hedefler güncellendi: {yeni} yeni, {degisen} değişen, {ayni} aynı.', { yeni: done.created, degisen: done.changed, ayni: done.same })}
        </Alert>
      )}
      {preview && file && (
        <Dialog open fullWidth maxWidth="md" onClose={busy ? undefined : () => setPreview(null)}>
          <DialogTitle>{t('Ciro hedeflerini içe aktar')}</DialogTitle>
          <DialogContent>
            <Typography sx={{ mb: 1.5 }}>
              <b>{file.name}</b>: {t('{yeni} yeni, {degisecek} değişecek, {ayni} aynı, {hatali} hatalı satır.', { yeni: preview.summary.created, degisecek: preview.summary.changed, ayni: preview.summary.same, hatali: preview.summary.errors })}
            </Typography>
            {preview.summary.errors > 0 && (
              <Alert severity="warning" sx={{ mb: 1.5 }}>
                {t('Hatalı satırlar düzeltilmeden hiçbir hedef değişmez. Dosyayı düzeltip yeniden yükleyin.')}
              </Alert>
            )}
            <ResponsiveTable
              label={label}
              rows={preview.rows}
              rowKey={(r) => String(r.row)}
              card={(r) => ({
                title: r.branchName ?? t('Satır {row}', { row: r.row }),
                badge: <Chip size="small" label={t(STATUS[r.status].label)} color={STATUS[r.status].color} />,
                fields: [
                  { label: t('Satır'), value: r.row },
                  { label: r.status === 'ERROR' ? t('Hata') : t('Değişiklik'), value: change(r) },
                ],
              })}
            >
              <Table size="small" aria-label={label}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('Satır')}</TableCell>
                    <TableCell>{t('Şube')}</TableCell>
                    <TableCell>{t('Durum')}</TableCell>
                    <TableCell>{t('Değişiklik')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {preview.rows.map((r) => (
                    <TableRow key={r.row}>
                      <TableCell>{r.row}</TableCell>
                      <TableCell>{r.branchName ?? '–'}</TableCell>
                      <TableCell>
                        <Chip size="small" label={t(STATUS[r.status].label)} color={STATUS[r.status].color} />
                      </TableCell>
                      <TableCell>{change(r)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </ResponsiveTable>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setPreview(null)} disabled={busy}>{t('Vazgeç')}</Button>
            <Button
              variant="contained"
              onClick={apply}
              disabled={busy || preview.summary.errors > 0 || preview.summary.created + preview.summary.changed === 0}
            >
              {t('Uygula')}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
}
