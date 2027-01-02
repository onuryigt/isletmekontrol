import { useSafePost } from '../../../lib/safePost';
import AddIcon from '@mui/icons-material/Add';
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  List,
  ListItemButton,
  ListItemText,
  MenuItem,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert, Loading } from '../../../components/common';
import { FilterRow, KEEP_VISIBLE, StatTile } from '../../../components/ui';
import { ACCOUNTING_INVALIDATE, type AssetList, type FixedAsset, type InvoiceLineCandidate, parseMoney, qs, useAsset, useAssetLines, useAssets } from '../../../lib/accounting';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { AssigneePicker, assigneeBody, NO_ASSIGNEE, type Assignee } from './AssigneePicker';
import { DownloadButton } from './shared';
import { currentLocale, t, tx } from '../../../i18n';

const STATUS_OPTIONS = [
  { value: 'ACTIVE', label: tx('Kullanımda') },
  { value: 'DISPOSED', label: tx('Elden çıkan') },
  { value: 'ALL', label: tx('Tümü') },
];

function AssetCard({ a, onOpen }: { a: FixedAsset; onOpen(): void }) {
  return (
    <Card variant="outlined" sx={{ height: '100%' }}>
      <CardActionArea onClick={onOpen} sx={{ p: 1.5, height: '100%' }} aria-label={`${a.code} ${a.name}`}>
        <Stack direction="row" justifyContent="space-between" gap={1}>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="subtitle2" noWrap>
              {a.name}
            </Typography>
            <Typography variant="caption" color="text.secondary">
              {a.code} · {a.categoryLabel} · {a.branch.name}
            </Typography>
          </Box>
          {a.status === 'DISPOSED' && <Chip size="small" label={t('Elden çıktı')} />}
        </Stack>
        <Stack direction="row" justifyContent="space-between" sx={{ mt: 1 }}>
          <Typography variant="body2">{t('Net değer')}{' '}{fmtMoney(a.netBookValue)}</Typography>
          <Typography variant="caption" color="text.secondary">
            {t('Maliyet')}{' '}{fmtMoney(a.cost)}
          </Typography>
        </Stack>
        <Typography variant="caption" color={a.holder && !a.holder.left ? 'text.secondary' : 'warning.main'} display="block" sx={{ mt: 0.5 }}>
          {a.holder ? `${t('Zimmet: {kisi}', { kisi: a.holder.name })}${a.holder.left ? ` · ${t('işten ayrıldı, geri alın')}` : ''}` : a.status === 'ACTIVE' ? t('Zimmetsiz') : ''}
        </Typography>
      </CardActionArea>
    </Card>
  );
}

type FormState = { branchId: string; name: string; category: string; acquisitionDate: string; cost: string; salvage: string; life: string; method: string; serialNo: string; accountCode: string; holder: Assignee; note: string };

function CreateDialog({ list, onClose }: { list: AssetList; onClose(): void }) {
  const [f, setF] = useState<FormState>({
    branchId: list.manageBranches[0]?.id ?? '',
    name: '',
    category: 'KITCHEN',
    acquisitionDate: list.today,
    cost: '',
    salvage: '',
    life: String(list.categories.find((c) => c.key === 'KITCHEN')?.years ?? 5),
    method: 'STRAIGHT_LINE',
    serialNo: '',
    accountCode: '',
    holder: NO_ASSIGNEE,
    note: '',
  });
  const set = (patch: Partial<FormState>) => setF((s) => ({ ...s, ...patch }));
  const safe = useSafePost();
  const create = useAccountMutation((api, body: object) => safe.post(api, '/accounting/fixed-assets', body), ACCOUNTING_INVALIDATE);
  const cost = parseMoney(f.cost);
  const salvage = f.salvage.trim() ? parseMoney(f.salvage) : 0;
  const life = Number(f.life);
  const errors = {
    name: !f.name.trim(),
    cost: cost === null || cost <= 0,
    salvage: salvage === null || (cost !== null && salvage >= cost),
    life: !Number.isInteger(life) || life < 1 || life > 50,
  };
  const bad = Object.values(errors).some(Boolean) || !f.branchId;
  const submit = () =>
    create.mutate(
      {
        branchId: f.branchId,
        name: f.name.trim(),
        category: f.category,
        acquisitionDate: f.acquisitionDate,
        cost,
        salvageValue: salvage ?? 0,
        usefulLifeYears: life,
        method: f.method,
        serialNo: f.serialNo.trim() || null,
        accountCode: f.accountCode.trim() || null,
        note: f.note.trim() || null,
        assignee: assigneeBody(f.holder),
      },
      { onSuccess: onClose },
    );
  return (
    <Dialog open onClose={create.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t('Demirbaş ekle')}</DialogTitle>
      <DialogContent>
        <Grid container spacing={2} sx={{ pt: 1 }}>
          {list.manageBranches.length > 1 && (
            <Grid size={12}>
              <TextField select fullWidth label={t('Şube')} value={f.branchId} onChange={(e) => set({ branchId: e.target.value })}>
                {list.manageBranches.map((b) => (
                  <MenuItem key={b.id} value={b.id}>
                    {b.name}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
          )}
          <Grid size={12}>
            <TextField fullWidth required label={t('Ad')} value={f.name} onChange={(e) => set({ name: e.target.value })} inputProps={{ maxLength: 120 }} />
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField
              select
              fullWidth
              label={t('Tür')}
              value={f.category}
              onChange={(e) => set({ category: e.target.value, life: String(list.categories.find((c) => c.key === e.target.value)?.years ?? f.life) })}
            >
              {list.categories.map((c) => (
                <MenuItem key={c.key} value={c.key}>
                  {c.label}
                </MenuItem>
              ))}
            </TextField>
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField fullWidth type="date" label={t('Alış tarihi')} value={f.acquisitionDate} onChange={(e) => set({ acquisitionDate: e.target.value })} InputLabelProps={{ shrink: true }} />
          </Grid>
          <Grid size={{ xs: 6 }}>
            <TextField fullWidth required label={t('Maliyet (₺, KDV hariç)')} value={f.cost} onChange={(e) => set({ cost: e.target.value })} error={!!f.cost && errors.cost} inputProps={{ inputMode: 'decimal' }} />
          </Grid>
          <Grid size={{ xs: 6 }}>
            <TextField fullWidth label={t('Hurda değeri (₺)')} value={f.salvage} onChange={(e) => set({ salvage: e.target.value })} error={!!f.salvage && errors.salvage} helperText={errors.salvage && f.salvage ? t('Maliyetten küçük olmalı') : ' '} inputProps={{ inputMode: 'decimal' }} />
          </Grid>
          <Grid size={{ xs: 6 }}>
            <TextField fullWidth label={t('Faydalı ömür (yıl)')} value={f.life} onChange={(e) => set({ life: e.target.value })} error={errors.life} inputProps={{ inputMode: 'numeric' }} />
          </Grid>
          <Grid size={{ xs: 6 }}>
            <TextField select fullWidth label={t('Yöntem')} value={f.method} onChange={(e) => set({ method: e.target.value })}>
              {list.methods.map((m) => (
                <MenuItem key={m.key} value={m.key}>
                  {m.label}
                </MenuItem>
              ))}
            </TextField>
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField fullWidth label={t('Seri no')} value={f.serialNo} onChange={(e) => set({ serialNo: e.target.value })} inputProps={{ maxLength: 60 }} />
          </Grid>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField fullWidth label={t('Hesap kodu')} placeholder="255" value={f.accountCode} onChange={(e) => set({ accountCode: e.target.value })} inputProps={{ maxLength: 40 }} />
          </Grid>
          <Grid size={12}>
            <AssigneePicker branchId={f.branchId || undefined} value={f.holder} onChange={(holder) => set({ holder })} />
          </Grid>
          <Grid size={12}>
            <TextField fullWidth multiline minRows={2} label={t('Not')} value={f.note} onChange={(e) => set({ note: e.target.value })} inputProps={{ maxLength: 500 }} />
          </Grid>
        </Grid>
        <ErrorAlert error={create.error} />
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>{t('Vazgeç')}</Button>
        <Button variant="contained" disabled={bad || create.isPending} onClick={submit}>
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function FromInvoiceDialog({ businessId, list, onClose }: { businessId: string; list: AssetList; onClose(): void }) {
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<InvoiceLineCandidate | null>(null);
  const [category, setCategory] = useState('KITCHEN');
  const [holder, setHolder] = useState<Assignee>(NO_ASSIGNEE);
  const lines = useAssetLines(businessId, q.trim(), true);
  const create = useAccountMutation((api, body: object) => api.post('/accounting/fixed-assets/from-invoice', body), ACCOUNTING_INVALIDATE);
  return (
    <Dialog open onClose={create.isPending ? undefined : onClose} fullWidth maxWidth="sm">
      <DialogTitle>{t('Alış faturasından demirbaş')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {t('Onaylı alış faturalarının stok ürününe bağlanmamış kalemleri listelenir. Maliyet (KDV hariç, ÖTV dahil) ve tarih faturadan alınır; bir kalemden tek demirbaş açılır.')}
          </Typography>
          {!picked && (
            <>
              <TextField size="small" label={t('Kalem, belge no ya da tedarikçi ara')} value={q} onChange={(e) => setQ(e.target.value)} />
              {lines.isPending && <Loading rows={2} />}
              <ErrorAlert error={lines.error} />
              {lines.data && lines.data.items.length === 0 && <Alert severity="info">{t('Uygun fatura kalemi yok. Faturanın onaylı olduğundan ve kalemin stok ürününe bağlanmadığından emin olun.')}</Alert>}
              <List dense aria-label={t('Fatura kalemleri')}>
                {lines.data?.items.map((l) => (
                  <ListItemButton key={l.id} onClick={() => setPicked(l)}>
                    <ListItemText primary={`${l.productName} · ${fmtMoney(l.cost)}`} secondary={`${l.invoice.documentNo} · ${fmtDate(l.invoice.documentDate)} · ${l.invoice.partyName ?? ''} · ${l.invoice.branchName}`} />
                  </ListItemButton>
                ))}
              </List>
            </>
          )}
          {picked && (
            <>
              <Alert severity="info" action={<Button onClick={() => setPicked(null)}>{t('Değiştir')}</Button>}>
                {picked.productName} · {fmtMoney(picked.cost)} · {picked.invoice.documentNo}
              </Alert>
              <TextField select label={t('Tür')} value={category} onChange={(e) => setCategory(e.target.value)} helperText={t('Faydalı ömür {yil} yıl önerilir; sonra değiştirilebilir.', { yil: list.categories.find((c) => c.key === category)?.years ?? 5 })}>
                {list.categories.map((c) => (
                  <MenuItem key={c.key} value={c.key}>
                    {c.label}
                  </MenuItem>
                ))}
              </TextField>
              <AssigneePicker branchId={list.manageBranches.find((b) => b.businessId === businessId)?.id} value={holder} onChange={setHolder} />
            </>
          )}
          <ErrorAlert error={create.error} />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={create.isPending}>{t('Vazgeç')}</Button>
        <Button
          variant="contained"
          disabled={!picked || create.isPending}
          onClick={() => picked && create.mutate({ invoiceLineId: picked.id, category, assignee: assigneeBody(holder) }, { onSuccess: onClose })}
        >
          {t('Demirbaş aç')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function AssetDialog({ id, onClose }: { id: string; onClose(): void }) {
  const q = useAsset(id);
  const [mode, setMode] = useState<'view' | 'assign' | 'dispose'>('view');
  const [person, setPerson] = useState<Assignee>(NO_ASSIGNEE);
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState('');
  const act = useAccountMutation((api, v: { path: string; body: object }) => api.post(`/accounting/fixed-assets/${id}/${v.path}`, v.body), ACCOUNTING_INVALIDATE);
  const a = q.data?.id === id ? q.data : undefined;
  const done = () => {
    setMode('view');
    setPerson(NO_ASSIGNEE);
    setNote('');
    setAmount('');
  };
  const amountKurus = amount.trim() ? parseMoney(amount) : null;
  return (
    <Dialog open onClose={act.isPending ? undefined : onClose} fullWidth maxWidth="md">
      <DialogTitle>{a ? `${a.code} · ${a.name}` : t('Demirbaş')}</DialogTitle>
      <DialogContent>
        {q.isPending && <Loading />}
        <ErrorAlert error={q.error} />
        {a && (
          <Stack spacing={2}>
            <Grid container spacing={2}>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={t('Maliyet')} value={fmtMoney(a.cost)} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={t('Birikmiş amortisman')} value={fmtMoney(a.accumulated)} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={t('Net değer')} value={fmtMoney(a.netBookValue)} />
              </Grid>
              <Grid size={{ xs: 6, md: 3 }}>
                <StatTile label={t('Zimmet')} value={a.holder?.name ?? '—'} note={a.holder?.left ? t('İşten ayrıldı') : undefined} />
              </Grid>
            </Grid>
            <Typography variant="body2" color="text.secondary">
              {a.categoryLabel} · {a.branch.name} · {t('alış {tarih}', { tarih: fmtDate(a.acquisitionDate) })} · {t('{n} yıl, {yontem}', { n: a.usefulLifeYears, yontem: a.methodLabel })}
              {a.serialNo ? ` · ${t('seri {no}', { no: a.serialNo })}` : ''}
              {a.invoice ? ` · ${t('fatura {no} ({cari})', { no: a.invoice.documentNo, cari: a.invoice.partyName ?? '' })}` : ''}
            </Typography>
            {a.status === 'DISPOSED' && (
              <Alert severity="info">
                {t('{tarih} tarihinde elden çıktı: {not}', { tarih: a.disposedAt ? fmtDate(a.disposedAt) : '', not: a.disposalNote ?? '' })}
                {a.disposalAmount !== null ? ` · ${fmtMoney(a.disposalAmount)}` : ''}
                {a.disposalGain !== null ? ` · ${a.disposalGain >= 0 ? t('kâr') : t('zarar')} ${fmtMoney(Math.abs(a.disposalGain))}` : ''}
              </Alert>
            )}
            {mode === 'assign' && (
              <Card variant="outlined" sx={{ p: 2 }}>
                <Stack spacing={1.5}>
                  <AssigneePicker label={t('Kime zimmetlensin')} branchId={a.branch.id} value={person} onChange={setPerson} autoFocus />
                  <TextField label={t('Not')} value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 300 }} />
                  <Stack direction="row" gap={1}>
                    <Button variant="contained" disabled={!person.name.trim() || act.isPending} onClick={() => act.mutate({ path: 'assign', body: { ...assigneeBody(person), note: note.trim() || null } }, { onSuccess: done })}>
                      {t('Zimmetle')}
                    </Button>
                    <Button onClick={done}>{t('Vazgeç')}</Button>
                  </Stack>
                </Stack>
              </Card>
            )}
            {mode === 'dispose' && (
              <Card variant="outlined" sx={{ p: 2 }}>
                <Stack spacing={1.5}>
                  <TextField label={t('Çıkış nedeni')} placeholder={t('Satış, hurda, kayıp…')} value={note} onChange={(e) => setNote(e.target.value)} inputProps={{ maxLength: 300 }} autoFocus />
                  <TextField label={t('Satış tutarı (₺, isteğe bağlı)')} value={amount} onChange={(e) => setAmount(e.target.value)} error={!!amount && amountKurus === null} inputProps={{ inputMode: 'decimal' }} />
                  <Stack direction="row" gap={1}>
                    <Button
                      variant="contained"
                      color="warning"
                      disabled={note.trim().length < 3 || (!!amount && amountKurus === null) || act.isPending}
                      onClick={() => act.mutate({ path: 'dispose', body: { note: note.trim(), amount: amountKurus } }, { onSuccess: done })}
                    >
                      {t('Elden çıkar')}
                    </Button>
                    <Button onClick={done}>{t('Vazgeç')}</Button>
                  </Stack>
                </Stack>
              </Card>
            )}
            <ErrorAlert error={act.error} />
            <Typography variant="subtitle2">{t('Amortisman tablosu')}</Typography>
            <Box sx={{ overflowX: 'auto' }}>
              <Table size="small" aria-label={t('Amortisman tablosu')}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('Yıl')}</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {t('Dönem başı')}
                    </TableCell>
                    <TableCell align="right">{t('Amortisman')}</TableCell>
                    <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                      {t('Aylık')}
                    </TableCell>
                    <TableCell align="right">{t('Yıl sonu değer')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {a.schedule.map((r) => (
                    <TableRow key={r.year}>
                      <TableCell>{r.year}</TableCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        {fmtMoney(r.opening)}
                      </TableCell>
                      <TableCell align="right">{fmtMoney(r.depreciation)}</TableCell>
                      <TableCell align="right" sx={{ display: { xs: 'none', sm: 'table-cell' } }}>
                        {fmtMoney(r.monthly)}
                      </TableCell>
                      <TableCell align="right">{fmtMoney(r.closing)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </Box>
            <Typography variant="subtitle2">{t('Zimmet geçmişi')}</Typography>
            {a.assignments.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                {t('Henüz zimmet kaydı yok.')}
              </Typography>
            ) : (
              <List dense aria-label={t('Zimmet geçmişi')}>
                {a.assignments.map((z) => (
                  <ListItemText
                    key={z.id}
                    primary={z.returnedAt ? z.name : `${z.name} ${t('(şu an)')}`}
                    secondary={`${fmtDate(z.assignedAt)} – ${z.returnedAt ? fmtDate(z.returnedAt) : t('sürüyor')} · ${z.assignedByName}${z.note ? ` · ${z.note}` : ''}`}
                  />
                ))}
              </List>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        {a?.canManage && a.status === 'ACTIVE' && mode === 'view' && (
          <>
            <Button onClick={() => setMode('assign')}>{a.holder ? t('Zimmeti devret') : t('Zimmetle')}</Button>
            {a.holder && (
              <Button disabled={act.isPending} onClick={() => act.mutate({ path: 'return', body: {} })}>
                {t('Teslim al')}
              </Button>
            )}
            <Button color="warning" onClick={() => setMode('dispose')}>
              {t('Elden çıkar')}
            </Button>
          </>
        )}
        <Button onClick={onClose} disabled={act.isPending}>{t('Kapat')}</Button>
      </DialogActions>
    </Dialog>
  );
}

export function AssetsTab({ businessId }: { businessId: string }) {
  const [status, setStatus] = useState('ACTIVE');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'create' | 'invoice' | null>(null);
  const list = useAssets({ businessId, status, q: q.trim() || undefined });
  const d = list.data;
  return (
    <Stack spacing={2}>
      <Typography variant="body2" color="text.secondary">
        {t('Mutfak ekipmanı, mobilya, kasa ve bilgisayar gibi demirbaşlar: alış faturasından açılır, yıllık amortismanı hesaplanır, kime zimmetli olduğu ve devir geçmişi tutulur.')}
      </Typography>
      <FilterRow direction={{ xs: 'column', sm: 'row' }} gap={1.5} alignItems={{ sm: 'center' }} flexWrap="wrap">
        <TextField select size="small" label={t('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 160 }}>
          {STATUS_OPTIONS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {t(o.label)}
            </MenuItem>
          ))}
        </TextField>
        <TextField {...KEEP_VISIBLE} size="small" label={t('Ara')} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Ad, kod, seri no, kişi')} />
        <Stack direction="row" gap={1} flexWrap="wrap" sx={{ ml: { sm: 'auto' } }}>
          <DownloadButton path={`/accounting/fixed-assets/export${qs({ businessId, status, format: 'xlsx' })}`} name="demirbaslar.xlsx" label={t('Excel')} disabled={!d?.items.length} />
          {d?.canManage && (
            <>
              <Button variant="outlined" startIcon={<ReceiptLongIcon />} onClick={() => setDialog('invoice')}>
                {t('Faturadan')}
              </Button>
              <Button variant="contained" startIcon={<AddIcon />} onClick={() => setDialog('create')}>
                {t('Demirbaş ekle')}
              </Button>
            </>
          )}
        </Stack>
      </FilterRow>
      {list.isPending && <Loading />}
      <ErrorAlert error={list.error} />
      {d && (
        <>
          <Grid container spacing={2}>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Kullanımdaki demirbaş')} value={d.summary.count.toLocaleString(currentLocale())} note={[d.summary.unassigned ? t('{n} zimmetsiz', { n: d.summary.unassigned }) : '', d.summary.heldByLeavers ? t('{heldByLeavers} ayrılan kişide', { heldByLeavers: d.summary.heldByLeavers }) : ''].filter(Boolean).join(' · ') || undefined} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Toplam maliyet')} value={fmtMoney(d.summary.cost)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Net defter değeri')} value={fmtMoney(d.summary.netBookValue)} />
            </Grid>
            <Grid size={{ xs: 6, md: 3 }}>
              <StatTile label={t('Bu yılın amortismanı')} value={fmtMoney(d.summary.yearDepreciation)} />
            </Grid>
          </Grid>
          {d.items.length === 0 ? (
            <EmptyState
              title={q || status !== 'ACTIVE' ? t('Bu süzgece uyan demirbaş yok') : t('Henüz demirbaş yok')}
              text={d.canManage ? t('Onaylı bir alış faturasının kaleminden ya da elle ekleyin.') : t('Demirbaş eklemek gider ve kasa yönetim yetkisi ister.')}
            />
          ) : (
            <Grid container spacing={1.5}>
              {d.items.map((a) => (
                <Grid key={a.id} size={{ xs: 12, sm: 6, lg: 4 }}>
                  <AssetCard a={a} onOpen={() => setOpen(a.id)} />
                </Grid>
              ))}
            </Grid>
          )}
          {d.truncated && <Alert severity="info">{t('İlk 500 demirbaş gösteriliyor; aramayı daraltın ya da Excel\'e aktarın.')}</Alert>}
        </>
      )}
      {dialog === 'create' && d && <CreateDialog list={d} onClose={() => setDialog(null)} />}
      {dialog === 'invoice' && d && <FromInvoiceDialog businessId={businessId} list={d} onClose={() => setDialog(null)} />}
      {open && <AssetDialog id={open} onClose={() => setOpen(null)} />}
    </Stack>
  );
}
