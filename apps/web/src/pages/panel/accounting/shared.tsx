import DownloadIcon from '@mui/icons-material/Download';
import { Alert, Button, Card, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, Typography } from '@mui/material';
import { useState } from 'react';

import { ErrorAlert } from '../../../components/common';
import type { TrialRow } from '../../../lib/accounting';
import { saveBlob } from '../../../lib/download';
import { fmtMoney } from '../../../lib/format';
import { useSession } from '../../../lib/session';
import { t } from '../../../i18n';

/** Tek dosya indirme düğmesi (Excel ya da CSV). */
export function DownloadButton({ path, name, label, disabled, ariaLabel, onDone }: { path: string; name: string; label: string; disabled?: boolean; ariaLabel?: string; onDone?(): void }) {
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const file = await api.download(path, name);
      saveBlob(file.blob, file.filename);
      onDone?.();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="small" variant="outlined" startIcon={<DownloadIcon />} disabled={busy || disabled} aria-label={busy ? undefined : ariaLabel} onClick={() => void run()}>
        {busy ? t('Hazırlanıyor…') : label}
      </Button>
      {!!error && <ErrorAlert error={error} />}
    </>
  );
}

/** Hesap bazında borç/alacak özeti. Dar ekranda yalnız kod, ad ve bakiye. */
export function TrialTable({ rows, label }: { rows: TrialRow[]; label: string }) {
  if (!rows.length) return <Alert severity="info">{t('Bu aralıkta muhasebe kaydı oluşturan belge yok.')}</Alert>;
  const total = rows.reduce((s, r) => ({ debit: s.debit + r.debit, credit: s.credit + r.credit }), { debit: 0, credit: 0 });
  return (
    <TableContainer component={Card}>
      <Table size="small" aria-label={label}>
        <TableHead>
          <TableRow>
            <TableCell>{t('Hesap')}</TableCell>
            <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
              {t('Borç')}
            </TableCell>
            <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
              {t('Alacak')}
            </TableCell>
            <TableCell align="right">{t('Bakiye')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.code}>
              <TableCell>
                <Typography variant="body2" fontWeight={600} component="span">
                  {r.code}
                </Typography>{' '}
                <Typography variant="body2" color="text.secondary" component="span">
                  {r.name}
                </Typography>
              </TableCell>
              <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>
                {r.debit ? fmtMoney(r.debit) : '—'}
              </TableCell>
              <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' }, whiteSpace: 'nowrap' }}>
                {r.credit ? fmtMoney(r.credit) : '—'}
              </TableCell>
              <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>
                {fmtMoney(Math.abs(r.balance))} {r.balance > 0 ? 'B' : r.balance < 0 ? 'A' : ''}
              </TableCell>
            </TableRow>
          ))}
          <TableRow>
            <TableCell sx={{ fontWeight: 700 }}>{t('Toplam')}</TableCell>
            <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' }, fontWeight: 700, whiteSpace: 'nowrap' }}>
              {fmtMoney(total.debit)}
            </TableCell>
            <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' }, fontWeight: 700, whiteSpace: 'nowrap' }}>
              {fmtMoney(total.credit)}
            </TableCell>
            <TableCell align="right" sx={{ fontWeight: 700 }}>
              {total.debit === total.credit ? t('Dengeli') : t('Dengesiz')}
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </TableContainer>
  );
}
