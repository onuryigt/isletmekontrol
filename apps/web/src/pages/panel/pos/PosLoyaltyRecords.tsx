import { Alert, Box, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { financeQs } from '../../../lib/finance';
import { fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';

const labels: Record<string, string> = {
  POINTS: 'Para puan', PRODUCT: 'Ürün puanı', STAMP: 'Damga', DISCOUNT: 'Yüzde indirim',
  EARN: 'Kazanım', REDEEM: 'Harcama', EXPIRE: 'Süre dolumu', ADJUST: 'Düzeltme',
  PENDING: 'Beklemede', SUCCESS: 'Tamamlandı', REJECTED: 'Reddedildi', REVERSED: 'Geri alındı',
  OPEN: 'Açık', PAID: 'Kapandı', CANCELLED: 'İptal', MERGED: 'Birleştirildi',
};
interface Row {
  id: string;
  name: string;
  number: number;
  createdAt: string;
  status: string;
  total: number;
  amount: number | null;
  refundedTotal: number;
  points?: number;
  mode?: string;
  kind: string;
  balance: number;
  code: string;
  posWallet?: { email: string | null; verifiedAt: string | null; consentAt: string | null };
}
const headers = {
  cards: ['Müşteri', 'Kod', 'Bakiye', 'E-posta', 'Kampanya izni', 'İşlemler'],
  history: ['Tarih', 'Müşteri', 'Tür', 'Puan', 'Tutar', 'Durum'],
  tickets: ['Adisyon no', 'Tarih', 'Müşteri', 'Mod', 'İndirim', 'İşlemler'],
};

export function PosLoyaltyRecords({ businessId, view }: { businessId: string; view: string }) {
  const { api, accountId } = useSession();
  const [filters, setFilters] = useState({ q: '', consent: '', verified: '', status: '', offset: 0 });
  const [selected, select] = useState<Row | null>(null);
  const cards = view === 'cards';
  const tickets = view === 'tickets';
  const path = '/pos-admin/loyalty/records' + financeQs({ businessId, view, ...filters });
  const records = useQuery({ queryKey: ['pos-loyalty-records', accountId, path], queryFn: () => api.get<{ items: Row[] }>(path) });
  const rows = records.data?.items ?? [];
  const cells = (r: Row) => {
    if (cards) return [r.name, r.code, r.balance, r.posWallet?.email ? r.posWallet.email + (r.posWallet.verifiedAt ? ' ✓' : ' · Doğrulanmadı') : '—', r.posWallet?.consentAt ? 'Var' : 'Yok',
      <Button onClick={() => select(r)}>{r.posWallet ? 'Düzenle' : 'Cüzdana kaydet'}</Button>];
    const amount = r.amount === null ? '—' : fmtMoney(r.amount);
    if (tickets) return ['#' + r.number, fmtDateTime(r.createdAt), r.name, r.mode ? labels[r.mode] : '—', amount, <Button onClick={() => select(r)}>Ayrıntı</Button>];
    return [fmtDateTime(r.createdAt), r.name, labels[r.kind], r.points, amount, labels[r.status]];
  };
  return <SectionCard>
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={1}>
        <TextField fullWidth size="small" label={tickets ? 'Adisyon no veya müşteri' : cards ? 'Ad, telefon, kod veya izinli e-posta' : 'Müşteri adı veya telefon'}
          value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value, offset: 0 })} />
        {cards && (['verified', 'consent'] as const).map((key) => (
          <TextField select size="small" sx={{ minWidth: 185 }} key={key} value={filters[key]} label={key === 'verified' ? 'E-posta doğrulaması' : 'Kampanya izni'}
            onChange={(e) => setFilters({ ...filters, [key]: e.target.value, offset: 0 })}>
            <MenuItem value="">Tümü</MenuItem><MenuItem value="yes">Var</MenuItem><MenuItem value="no">Yok</MenuItem>
          </TextField>
        ))}
        {view === 'history' && <TextField select size="small" sx={{ minWidth: 220 }} label="Durum" value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value, offset: 0 })}>
          <MenuItem value="">Defter hareketleri</MenuItem>
          {['PENDING', 'SUCCESS', 'REJECTED', 'REVERSED'].map((s) => <MenuItem key={s} value={s}>{labels[s]}</MenuItem>)}
        </TextField>}
      </Stack>
      <ErrorAlert error={records.error} />
      {records.isPending ? <Loading /> : !rows.length ? <Typography>Kayıt bulunamadı.</Typography> : (
        <TableContainer>
          <Table size="small">
            <TableHead><TableRow>{headers[view as keyof typeof headers].map((h) => <TableCell key={h}>{h}</TableCell>)}</TableRow></TableHead>
            <TableBody>{rows.slice(0, 50).map((r) => <TableRow key={r.id}>{cells(r).map((c, i) => <TableCell key={i}>{c}</TableCell>)}</TableRow>)}</TableBody>
          </Table>
        </TableContainer>
      )}
      <Box>
        <Button disabled={!filters.offset} onClick={() => setFilters({ ...filters, offset: filters.offset - 50 })}>Önceki</Button>
        <Button disabled={rows.length <= 50} onClick={() => setFilters({ ...filters, offset: filters.offset + 50 })}>Sonraki</Button>
      </Box>
    </Stack>
    {selected && (cards ? <Wallet row={selected} businessId={businessId} close={() => select(null)} /> : (
      <Dialog open onClose={() => select(null)}>
        <DialogTitle>Adisyon #{selected.number} · {labels[selected.status]}</DialogTitle>
        <DialogContent>
          <Typography>{selected.name} · {fmtDateTime(selected.createdAt)}</Typography>
          <Typography>Adisyon {fmtMoney(selected.total)} · İade {fmtMoney(selected.refundedTotal)}</Typography>
          <Typography>Sadakat indirimi {fmtMoney(selected.amount ?? 0)} · Kapanışta kazanılan {selected.points ?? '—'}</Typography>
        </DialogContent>
        <DialogActions><Button onClick={() => select(null)}>Kapat</Button></DialogActions>
      </Dialog>
    ))}
  </SectionCard>;
}

function Wallet({ row, businessId, close }: { row: Row; businessId: string; close(): void }) {
  const [email, setEmail] = useState(row.posWallet?.email ?? '');
  const [consent, allow] = useState(!!row.posWallet?.consentAt);
  const save = useAccountMutation((api) => api.put('/pos-admin/loyalty/wallet', { businessId, memberId: row.id, email: email.trim() || null, consent }), ['pos-loyalty-records']);
  return <Dialog open onClose={close}>
    <DialogTitle>{row.name} · Üye cüzdanı</DialogTitle>
    <DialogContent>
      <Stack spacing={1.5} sx={{ mt: 1 }}>
        <TextField label="E-posta" type="email" value={email} onChange={(e) => { setEmail(e.target.value); allow(false); }} />
        <FormControlLabel label="Üye kampanya iletilerine izin verdi" control={<Checkbox checked={consent} disabled={!email.trim()} onChange={(_, v) => allow(v)} />} />
        <Alert severity="info">Adres değişince önceki izin ve doğrulama kaldırılır.</Alert>
        <ErrorAlert error={save.error} />
      </Stack>
    </DialogContent>
    <DialogActions>
      <Button onClick={close}>İptal</Button>
      <Button variant="contained" onClick={() => save.mutate(undefined, { onSuccess: close })} disabled={save.isPending}>Kaydet</Button>
    </DialogActions>
  </Dialog>;
}
