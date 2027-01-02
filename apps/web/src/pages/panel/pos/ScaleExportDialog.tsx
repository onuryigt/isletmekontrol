/** Terazi ürün dosyası: şubenin kilogramla satılan ürünleri, kodları ve kg fiyatları; giremeyenler nedeniyle listelenir. */
import DownloadIcon from '@mui/icons-material/Download';
import MailOutlineIcon from '@mui/icons-material/MailOutline';
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { saveBlob } from '../../../lib/download';
import { financeQs } from '../../../lib/finance';
import { fmtMoney, fmtNumber } from '../../../lib/format';
import type { MenuAdmin } from '../../../lib/pos';
import { useAccountQuery } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { useNarrow } from './common';
import { t, tx } from '../../../i18n';

interface ScaleSkip {
  itemId: string;
  name: string;
  reason: 'NO_CODE' | 'CODE_TAKEN' | 'OPEN_PRICE';
  takenBy: string | null;
}
interface ScaleList {
  branchId: string;
  branchName: string;
  prefix: string;
  currency?: string;
  /** Dosyanın gönderileceği kendi adresi; e-posta kapalıysa boş. */
  mailTo?: string | null;
  items: { itemId: string; code: string; name: string; pricePerKg: number }[];
  skipped: ScaleSkip[];
}

/** Terazinin etikete bastığı önek. */
const PREFIXES = [
  { value: '27', label: tx('27 · gram') },
  { value: '28', label: tx('28 · tutar') },
  { value: '29', label: tx('29 · gram') },
];

function skipText(s: ScaleSkip) {
  if (s.reason === 'CODE_TAKEN') return t('{ad}: kodu kasada "{urun}" ürününü buluyor.', { ad: s.name, urun: s.takenBy ?? '' });
  if (s.reason === 'OPEN_PRICE') return t('{ad}: fiyatı kasada girilen ürün.', { ad: s.name });
  return t('{ad}: 1-5 haneli sayısal kısa kodu yok.', { ad: s.name });
}

export function ScaleExportDialog({ menu, initialBranch, onClose }: { menu: MenuAdmin; initialBranch?: string; onClose(): void }) {
  const narrow = useNarrow();
  const { api } = useSession();
  const branches = menu.branches.filter((b) => b.editable);
  const [branchId, setBranchId] = useState(branches.find((b) => b.id === initialBranch)?.id ?? branches[0]?.id ?? '');
  const [prefix, setPrefix] = useState('27');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [sent, setSent] = useState<{ to: string; key: string } | null>(null);
  const key = `${branchId}:${prefix}`;
  const path = (format: string) => `/pos/menu/scale-export${financeQs({ branchId, format, prefix })}`;
  // `pos-menu`: ürün, kod ya da fiyat değişince liste de yenilenir.
  const q = useAccountQuery<ScaleList>('pos-menu', path('json'), !!branchId, ['scale-export', branchId, prefix]);
  const list = q.data;

  const download = async (format: 'csv' | 'xlsx') => {
    setBusy(true);
    setError(null);
    try {
      const out = await api.download(path(format), `terazi.${format}`);
      saveBlob(out.blob, out.filename);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    setBusy(true);
    setError(null);
    setSent(null);
    setSending(true);
    try {
      const out = await api.post<{ to: string }>('/pos/menu/scale-export/mail', { branchId, prefix, format: 'csv' });
      setSent({ to: out.to, key });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
      setSending(false);
    }
  };

  return (
    <Dialog open onClose={sending ? undefined : onClose} maxWidth="sm" fullWidth fullScreen={narrow} aria-labelledby="pos-scale-title">
      <DialogTitle id="pos-scale-title">{t('Terazi dosyası')}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>{t('Kilogramla satılan ürünlerin kodu, adı ve kg fiyatı. Dosyayı terazinin programına yükleyin; terazinin bastığı etiket kasada okutulunca aynı ürün bulunur.')}</DialogContentText>
        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} sx={{ mb: 2, pt: 0.5 }}>
          <TextField select fullWidth label={t('Şube')} value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            {branches.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField select fullWidth label={t('Terazi etiketi')} value={prefix} onChange={(e) => setPrefix(e.target.value)}>
            {PREFIXES.map((p) => (
              <MenuItem key={p.value} value={p.value}>
                {t(p.label)}
              </MenuItem>
            ))}
          </TextField>
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
          {prefix === '28' ? t('Tutar basan etikete en çok 999,99 {birim} sığar.', { birim: !list?.currency || list.currency === 'TRY' ? 'TL' : list.currency }) : t('Etiketin ilk iki hanesidir; terazinizin ayarından bakın.')}
        </Typography>
        <Box aria-live="polite">
          {q.isPending ? (
            <Loading rows={3} />
          ) : !list ? (
            <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />
          ) : (
            <Stack spacing={2}>
              <Typography fontWeight={700}>{t('{adet} ürün dosyaya girer.', { adet: fmtNumber(list.items.length) })}</Typography>
              {list.items.length > 0 && (
                <TableContainer tabIndex={0} sx={{ maxHeight: 240 }}>
                  <Table size="small" stickyHeader aria-label={t('Dosyadaki ürünler')}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{t('Kod')}</TableCell>
                        <TableCell>{t('Ürün')}</TableCell>
                        <TableCell align="right">{t('Kg fiyatı')}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {list.items.map((i) => (
                        <TableRow key={i.itemId}>
                          <TableCell sx={{ fontVariantNumeric: 'tabular-nums' }}>{i.code}</TableCell>
                          <TableCell>{i.name}</TableCell>
                          <TableCell align="right" sx={{ fontVariantNumeric: 'tabular-nums' }}>
                            {fmtMoney(i.pricePerKg, list.currency)}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
              {list.skipped.length > 0 && (
                <Alert severity="warning" sx={{ overflowWrap: 'anywhere' }}>
                  <b>{t('{adet} ürün dosyaya giremiyor', { adet: fmtNumber(list.skipped.length) })}</b>
                  <Box component="ul" tabIndex={0} aria-label={t('Dosyaya giremeyen ürünler')} sx={{ m: 0, mt: 0.5, pl: 2, maxHeight: 180, overflow: 'auto' }}>
                    {list.skipped.map((s) => (
                      <li key={s.itemId}>{skipText(s)}</li>
                    ))}
                  </Box>
                </Alert>
              )}
            </Stack>
          )}
        </Box>
        <Box sx={{ mt: 2 }}>
          <ErrorAlert error={error} />
          {sent?.key === key && (
            <Alert severity="success" sx={{ overflowWrap: 'anywhere' }}>
              {t('Dosya {adres} adresine gönderildi.', { adres: sent.to })}
            </Alert>
          )}
        </Box>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', rowGap: 1 }}>
        <Button onClick={onClose} disabled={sending}>{t('Kapat')}</Button>
        {list?.mailTo && (
          <Button startIcon={<MailOutlineIcon />} disabled={busy || !list.items.length} onClick={() => void send()}>
            {t('E-postama gönder')}
          </Button>
        )}
        <Button startIcon={<DownloadIcon />} disabled={busy || !list?.items.length} onClick={() => void download('xlsx')}>
          {t('Excel (.xlsx) indir')}
        </Button>
        <Button variant="contained" startIcon={<DownloadIcon />} disabled={busy || !list?.items.length} onClick={() => void download('csv')}>
          {t('CSV indir')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
