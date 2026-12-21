import CalculateIcon from '@mui/icons-material/Calculate';
import {
  Alert,
  Button,
  Card,
  CardContent,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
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

import { EmptyState, ErrorAlert } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { type Bill, BILL_STATUS_LABEL, FEE_KIND_LABEL, MERKEZ_INVALIDATE, type OfficeSettings, previousMonth, todayLocal, useBills, useOfficeSettings } from '../../../lib/franchiseOffice';
import { useAccountMutation } from '../../../lib/queries';
import { ReasonDialog } from '../finance/ledgerCommon';

const STATUS_COLOR = { DRAFT: 'default', ISSUED: 'success', VOID: 'error' } as const;

function StatusChip({ b }: { b: Bill }) {
  return <Chip size="small" color={STATUS_COLOR[b.status]} label={`${BILL_STATUS_LABEL[b.status]}${b.source === 'AUTO' && b.status === 'DRAFT' ? ' (otomatik)' : ''}`} />;
}

interface GenResult {
  created: number;
  refreshed: number;
  skippedIssued: number;
  noItems: number;
}

export function BillsTab() {
  const [month, setMonth] = useState(previousMonth(todayLocal()));
  const [status, setStatus] = useState('');
  const q = useBills(month, status);
  const [open, setOpen] = useState<Bill | null>(null);
  const [result, setResult] = useState<GenResult | null>(null);
  const gen = useAccountMutation((api, body: { month: string }) => api.post<GenResult>('/franchise-office/bills/generate', body), MERKEZ_INVALIDATE);
  const bills = q.data ?? [];
  const total = bills.filter((b) => b.status !== 'VOID').reduce((a, b) => a + b.grandTotal, 0);
  const settings = useOfficeSettings();
  return (
    <Stack spacing={2}>
      {settings.data && <SettingsCard s={settings.data} />}
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} role="group" aria-label="Süzgeçler">
        <TextField size="small" type="month" label="Dönem" value={month} onChange={(e) => setMonth(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField select size="small" label="Durum" value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
          <MenuItem value="">Hepsi</MenuItem>
          <MenuItem value="DRAFT">Taslak</MenuItem>
          <MenuItem value="ISSUED">Kesildi</MenuItem>
          <MenuItem value="VOID">İptal</MenuItem>
        </TextField>
        <Button variant="contained" startIcon={<CalculateIcon />} disabled={!month || gen.isPending} onClick={() => gen.mutate({ month }, { onSuccess: (r) => setResult(r) })}>
          Dönem taslaklarını hesapla
        </Button>
      </Stack>
      <ErrorAlert error={gen.error} />
      {result && (
        <Alert severity="success" onClose={() => setResult(null)}>
          {result.created} yeni taslak, {result.refreshed} taslak güncellendi. Kesilmiş {result.skippedIssued} fatura değişmedi; kalemi olmayan {result.noItems} şube atlandı.
        </Alert>
      )}
      <Typography variant="body2" color="text.secondary">
        Dönem bitince taslaklar zamanlayıcıyla da hazırlanır; kesme her zaman elle yapılır. Dönem toplamı (KDV dahil, iptaller hariç): {fmtMoney(total)}
      </Typography>
      <ResponsiveTable
        label="Dönem faturaları"
        rows={bills}
        rowKey={(b) => b.id}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        empty={<EmptyState title="Bu dönemde fatura yok" text="Ücret kalemi olan şubeler için taslakları hesaplayın." />}
        card={(b) => ({
          title: b.branchName,
          subtitle: `${fmtDate(b.periodStart)} – ${fmtDate(b.periodEnd)}${b.number ? ` · ${b.number}` : ''}`,
          amount: fmtMoney(b.grandTotal),
          amountLabel: 'KDV dahil',
          badge: <StatusChip b={b} />,
          fields: [
            { label: 'Net ciro', value: fmtMoney(b.netRevenue) },
            { label: 'KDV hariç', value: fmtMoney(b.total) },
            { label: 'Kalem', value: String(b.lines.length) },
          ],
          onOpen: () => setOpen(b),
        })}
      >
        <TableContainer component={Card}>
          <Table size="small" aria-label="Dönem faturaları">
            <TableHead>
              <TableRow>
                <TableCell>Şube</TableCell>
                <TableCell>Dönem</TableCell>
                <TableCell>Numara</TableCell>
                <TableCell>Durum</TableCell>
                <TableCell align="right">Net ciro</TableCell>
                <TableCell align="right">KDV hariç</TableCell>
                <TableCell align="right">KDV dahil</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {bills.map((b) => (
                <TableRow key={b.id} hover>
                  <TableCell>{b.branchName}</TableCell>
                  <TableCell>
                    {fmtDate(b.periodStart)} – {fmtDate(b.periodEnd)}
                  </TableCell>
                  <TableCell>{b.number ?? '—'}</TableCell>
                  <TableCell>
                    <StatusChip b={b} />
                  </TableCell>
                  <TableCell align="right">{fmtMoney(b.netRevenue)}</TableCell>
                  <TableCell align="right">{fmtMoney(b.total)}</TableCell>
                  <TableCell align="right">{fmtMoney(b.grandTotal)}</TableCell>
                  <TableCell align="right">
                    <Button size="small" onClick={() => setOpen(b)} aria-label={`${b.branchName} faturasını aç`}>
                      Aç
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </ResponsiveTable>
      {open && <BillDialog bill={open} onClose={() => setOpen(null)} />}
    </Stack>
  );
}

function BillDialog({ bill, onClose }: { bill: Bill; onClose(): void }) {
  const issue = useAccountMutation((api, id: string) => api.post(`/franchise-office/bills/${id}/issue`, {}), MERKEZ_INVALIDATE);
  const voidM = useAccountMutation((api, v: { id: string; reason: string }) => api.post(`/franchise-office/bills/${v.id}/void`, { reason: v.reason }), MERKEZ_INVALIDATE);
  const [voiding, setVoiding] = useState(false);
  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>
        {bill.branchName} · {fmtDate(bill.periodStart)} – {fmtDate(bill.periodEnd)} {bill.number ? `· ${bill.number}` : ''}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <ErrorAlert error={issue.error} />
          <Stack direction="row" spacing={1} alignItems="center">
            <StatusChip b={bill} />
            <Typography variant="body2">Dönem net cirosu: {fmtMoney(bill.netRevenue)}</Typography>
          </Stack>
          {bill.voidReason && <Alert severity="error">İptal nedeni: {bill.voidReason}</Alert>}
          {bill.status === 'DRAFT' && (
            <Typography variant="body2" color="text.secondary">
              Kesince merkez şubesinde satış, şubede alış faturası (fatura defteri) açılır ve genel toplam şubenin merkez carisine borç yazılır. Bu belgeler yalnız buradan iptal edilir.
            </Typography>
          )}
          {bill.salesInvoiceId && (
            <Typography variant="body2" color="text.secondary">
              Fatura defterinde: merkezde satış, şubede alış faturası {bill.number}.
            </Typography>
          )}
          <TableContainer>
            <Table size="small" aria-label="Fatura kalemleri">
              <TableHead>
                <TableRow>
                  <TableCell>Kalem</TableCell>
                  <TableCell>Günler</TableCell>
                  <TableCell align="right">Taban</TableCell>
                  <TableCell align="right">Oran</TableCell>
                  <TableCell align="right">Tutar</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {bill.lines.map((l, i) => (
                  <TableRow key={`${l.itemId}-${i}`}>
                    <TableCell>
                      {l.name} <Typography component="span" variant="caption" color="text.secondary">({FEE_KIND_LABEL[l.kind]})</Typography>
                      {l.note && (
                        <Typography variant="caption" display="block" color="text.secondary">
                          {l.note}
                        </Typography>
                      )}
                    </TableCell>
                    <TableCell>
                      {fmtDate(l.from)} – {fmtDate(l.to)} ({l.days}/{l.periodDays})
                    </TableCell>
                    <TableCell align="right">{l.base === null ? '—' : fmtMoney(l.base)}</TableCell>
                    <TableCell align="right">{l.rateBp === null ? '—' : `%${(l.rateBp / 100).toLocaleString('tr-TR')}`}</TableCell>
                    <TableCell align="right">{fmtMoney(l.amount)}</TableCell>
                  </TableRow>
                ))}
                <TableRow>
                  <TableCell colSpan={4}>Toplam (KDV hariç)</TableCell>
                  <TableCell align="right">{fmtMoney(bill.total)}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell colSpan={4}>KDV %{bill.vatRate}</TableCell>
                  <TableCell align="right">{fmtMoney(bill.vatTotal)}</TableCell>
                </TableRow>
                <TableRow>
                  <TableCell colSpan={4} sx={{ fontWeight: 700 }}>
                    Genel toplam
                  </TableCell>
                  <TableCell align="right" sx={{ fontWeight: 700 }}>
                    {fmtMoney(bill.grandTotal)}
                  </TableCell>
                </TableRow>
              </TableBody>
            </Table>
          </TableContainer>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => window.print()}>Yazdır</Button>
        {bill.canManage && bill.status !== 'VOID' && (
          <Button color="error" onClick={() => setVoiding(true)}>
            İptal et
          </Button>
        )}
        {bill.canManage && bill.status === 'DRAFT' && (
          <Button variant="contained" disabled={issue.isPending || bill.total <= 0} onClick={() => issue.mutate(bill.id, { onSuccess: onClose })}>
            Kes ve cariye yaz
          </Button>
        )}
        <Button onClick={onClose}>Kapat</Button>
      </DialogActions>
      <ReasonDialog
        open={voiding}
        title="Faturayı iptal et"
        text={bill.status === 'ISSUED' ? 'Kesilmiş fatura iptal edilince şube carisindeki borç hareketi ve fatura defterindeki iki belge (merkezde satış, şubede alış) de iptal edilir.' : 'Taslak iptal edilir; dönem taslakları yeniden hesaplanabilir.'}
        confirmLabel="İptal et"
        danger
        busy={voidM.isPending}
        error={voidM.error}
        onConfirm={(reason) => voidM.mutate({ id: bill.id, reason }, { onSuccess: onClose })}
        onClose={() => setVoiding(false)}
      />
    </Dialog>
  );
}

/** Merkez şubesi ve KDV oranı: yalnız hesap düzeyinde finans yöneticisi değiştirir. */
function SettingsCard({ s }: { s: OfficeSettings }) {
  const [hq, setHq] = useState(s.hqBranchId ?? '');
  const [vat, setVat] = useState(String(s.vatRate));
  const save = useAccountMutation((api, body: { hqBranchId: string | null; vatRate: number }) => api.put('/franchise-office/settings', body), MERKEZ_INVALIDATE);
  const vatNum = Number(vat);
  const vatOk = Number.isInteger(vatNum) && vatNum >= 0 && vatNum <= 100;
  return (
    <Card variant="outlined" data-tour="merkez-fatura-ayari">
      <CardContent>
        <Stack spacing={1.5}>
          <Typography variant="subtitle1">Fatura ayarları</Typography>
          {!s.hqBranchId && <Alert severity="warning">Merkez şubesi seçilmedi: fatura kesilemez. Ücret faturası merkez şubesinde satış, şubede alış faturası olarak yazılır.</Alert>}
          {s.canManage ? (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
              <TextField select size="small" label="Merkez şubesi" value={hq} onChange={(e) => setHq(e.target.value)} sx={{ minWidth: 240 }}>
                <MenuItem value="">Seçilmedi</MenuItem>
                {s.branches.map((b) => (
                  <MenuItem key={b.id} value={b.id}>
                    {b.name} · {b.businessName}
                  </MenuItem>
                ))}
              </TextField>
              <TextField size="small" label="KDV %" value={vat} onChange={(e) => setVat(e.target.value)} error={!vatOk} sx={{ width: 110 }} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
              <Button variant="outlined" disabled={save.isPending || !vatOk} onClick={() => save.mutate({ hqBranchId: hq || null, vatRate: vatNum })}>
                Kaydet
              </Button>
            </Stack>
          ) : (
            <Typography variant="body2">
              Merkez şubesi: {s.hqBranchName ?? 'seçilmedi'} · KDV %{s.vatRate}
            </Typography>
          )}
          <ErrorAlert error={save.error} />
        </Stack>
      </CardContent>
    </Card>
  );
}
