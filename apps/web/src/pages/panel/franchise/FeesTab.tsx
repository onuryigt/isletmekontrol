import AddIcon from '@mui/icons-material/Add';
import {
  Alert,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
} from '@mui/material';
import { useState } from 'react';

import { EmptyState, ErrorAlert } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { parseMoney } from '../../../lib/accounting';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { FEE_KIND_LABEL, type FeeBasis, type FeeItem, type FeeKind, type FeesResponse, MERKEZ_INVALIDATE, todayLocal, useFees } from '../../../lib/franchiseOffice';
import { useAccountMutation } from '../../../lib/queries';
import { writeMoney } from '../../../lib/numberInput';
import { currentLocale, t } from '../../../i18n';

function rateText(i: FeeItem, branches: FeesResponse['branches']) {
  if (i.basis === 'FIXED') return t('{tutar} / ay', { tutar: fmtMoney(i.amount ?? 0) });
  if (i.percent !== null) return t('%{oran} net ciro', { oran: i.percent.toLocaleString(currentLocale()) });
  const br = branches.find((b) => b.id === i.branchId);
  return br?.royaltyPercent !== null && br?.royaltyPercent !== undefined ? t('Şube oranı (%{oran})', { oran: br.royaltyPercent.toLocaleString(currentLocale()) }) : t('Şube oranı (tanımsız)');
}

const validity = (i: FeeItem) => `${fmtDate(i.validFrom)} – ${i.validTo ? fmtDate(i.validTo) : t('süresiz')}`;

export function FeesTab() {
  const [archived, setArchived] = useState(false);
  const q = useFees(archived);
  const [editing, setEditing] = useState<FeeItem | 'new' | null>(null);
  const archive = useAccountMutation((api, id: string) => api.delete(`/franchise-office/fees/${id}`), MERKEZ_INVALIDATE);
  const branches = q.data?.branches ?? [];
  const items = q.data?.items ?? [];
  const canManage = (id: string) => branches.find((b) => b.id === id)?.canManage ?? false;
  return (
    <Stack spacing={2}>
      <Alert severity="info">
        {t('Kalemler tarihlidir. Oran değişince eski kalemin bitiş tarihini girip yeni kalemi ertesi günden başlatın; dönem faturası her oranı kendi günlerinin cirosuna uygular. Yüzde kalemde aylık asgari tutar verilebilir.')}
      </Alert>
      <Stack direction="row" spacing={2} alignItems="center">
        {branches.some((b) => b.canManage) && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing('new')}>
            {t('Ücret kalemi ekle')}
          </Button>
        )}
        <FormControlLabel control={<Switch checked={archived} onChange={(e) => setArchived(e.target.checked)} />} label={t('Arşivlenenleri göster')} />
      </Stack>
      <ErrorAlert error={archive.error} />
      <ResponsiveTable
        label={t('Ücret kalemleri')}
        rows={items}
        rowKey={(i) => i.id}
        loading={q.isPending}
        error={q.error}
        onRetry={() => void q.refetch()}
        empty={<EmptyState title={t('Ücret kalemi yok')} text={t('Şubeye royalty, hizmet bedeli ya da pazarlama payı ekleyin.')} />}
        card={(i) => ({
          title: i.name,
          subtitle: `${i.branchName} · ${t(FEE_KIND_LABEL[i.kind])}`,
          amount: rateText(i, branches),
          badge: i.archived ? <Chip size="small" label={t('Arşiv')} /> : undefined,
          fields: [{ label: t('Geçerlilik'), value: validity(i) }, i.minAmount ? { label: t('Asgari'), value: fmtMoney(i.minAmount) } : null],
          actions:
            !i.archived && canManage(i.branchId) ? (
              <Stack direction="row" spacing={1}>
                <Button size="small" onClick={() => setEditing(i)} aria-label={t('{name} düzenle', { name: i.name })}>
                  {t('Düzenle')}
                </Button>
                <Button size="small" color="error" onClick={() => archive.mutate(i.id)} aria-label={t('{name} arşivle', { name: i.name })}>
                  {t('Arşivle')}
                </Button>
              </Stack>
            ) : undefined,
        })}
      >
        <TableContainer component={Card}>
          <Table size="small" aria-label={t('Ücret kalemleri')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Şube')}</TableCell>
                <TableCell>{t('Tür')}</TableCell>
                <TableCell>{t('Kalem|belge')}</TableCell>
                <TableCell>{t('Oran / tutar')}</TableCell>
                <TableCell align="right">{t('Asgari')}</TableCell>
                <TableCell>{t('Geçerlilik')}</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map((i) => (
                <TableRow key={i.id} sx={{ opacity: i.archived ? 0.6 : 1 }}>
                  <TableCell>{i.branchName}</TableCell>
                  <TableCell>{t(FEE_KIND_LABEL[i.kind])}</TableCell>
                  <TableCell>{i.name}</TableCell>
                  <TableCell>{rateText(i, branches)}</TableCell>
                  <TableCell align="right">{i.minAmount ? fmtMoney(i.minAmount) : '—'}</TableCell>
                  <TableCell>{validity(i)}</TableCell>
                  <TableCell align="right">
                    {!i.archived && canManage(i.branchId) && (
                      <>
                        <Button size="small" onClick={() => setEditing(i)} aria-label={t('{name} düzenle', { name: i.name })}>
                          {t('Düzenle')}
                        </Button>
                        <Button size="small" color="error" onClick={() => archive.mutate(i.id)} aria-label={t('{name} arşivle', { name: i.name })}>
                          {t('Arşivle')}
                        </Button>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </ResponsiveTable>
      {editing && <FeeDialog item={editing === 'new' ? null : editing} branches={branches.filter((b) => b.canManage)} onClose={() => setEditing(null)} />}
    </Stack>
  );
}

const money = (k: number | null) => (k === 0 ? '0' : writeMoney(k));

function FeeDialog({ item, branches, onClose }: { item: FeeItem | null; branches: FeesResponse['branches']; onClose(): void }) {
  const [branchId, setBranchId] = useState(item?.branchId ?? branches[0]?.id ?? '');
  const [kind, setKind] = useState<FeeKind>(item?.kind ?? 'ROYALTY');
  const [name, setName] = useState(item?.name ?? 'Royalty');
  const [basis, setBasis] = useState<FeeBasis>(item?.basis ?? 'PERCENT_NET');
  const [percent, setPercent] = useState(item?.percent === null || item?.percent === undefined ? '' : String(item.percent).replace('.', ','));
  const [amount, setAmount] = useState(money(item?.amount ?? null));
  const [minAmount, setMinAmount] = useState(money(item?.minAmount ?? null));
  const [validFrom, setValidFrom] = useState(item?.validFrom ?? `${todayLocal().slice(0, 7)}-01`);
  const [validTo, setValidTo] = useState(item?.validTo ?? '');
  const m = useAccountMutation((api, body: object) => (item ? api.put(`/franchise-office/fees/${item.id}`, body) : api.post('/franchise-office/fees', body)), MERKEZ_INVALIDATE);
  const pct = percent.trim() ? Number(percent.replace(',', '.')) : null;
  const amt = parseMoney(amount);
  const min = minAmount.trim() ? parseMoney(minAmount) : null;
  const pctOk = basis !== 'PERCENT_NET' || (pct === null ? kind === 'ROYALTY' : Number.isFinite(pct) && pct >= 0 && pct <= 50);
  const ok = branchId && name.trim() && validFrom && pctOk && (basis !== 'FIXED' || amt !== null) && (!minAmount.trim() || min !== null);
  return (
    <Dialog open onClose={m.isPending ? undefined : onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{item ? t('Ücret kalemini düzenle') : t('Ücret kalemi ekle')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <ErrorAlert error={m.error} />
          <TextField select size="small" label={t('Şube')} value={branchId} disabled={!!item} onChange={(e) => setBranchId(e.target.value)}>
            {branches.map((b) => (
              <MenuItem key={b.id} value={b.id}>
                {b.name}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            size="small"
            label={t('Tür')}
            value={kind}
            onChange={(e) => {
              const k = e.target.value as FeeKind;
              setKind(k);
              if (!item) setName(t(FEE_KIND_LABEL[k]));
            }}
          >
            {(Object.keys(FEE_KIND_LABEL) as FeeKind[]).map((k) => (
              <MenuItem key={k} value={k}>
                {t(FEE_KIND_LABEL[k])}
              </MenuItem>
            ))}
          </TextField>
          <TextField size="small" label={t('Kalem adı')} value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 120 } }} />
          <TextField select size="small" label={t('Hesap biçimi')} value={basis} onChange={(e) => setBasis(e.target.value as FeeBasis)}>
            <MenuItem value="PERCENT_NET">{t('Net cironun yüzdesi')}</MenuItem>
            <MenuItem value="FIXED">{t('Sabit aylık tutar')}</MenuItem>
          </TextField>
          {basis === 'PERCENT_NET' ? (
            <>
              <TextField size="small" label={t('Oran (%)')} value={percent} onChange={(e) => setPercent(e.target.value)} error={!pctOk} helperText={kind === 'ROYALTY' ? t('Boş bırakılırsa şubenin royalty oranı kullanılır.') : t('0 ile 50 arası, en çok iki ondalık.')} />
              <TextField size="small" label={t('Aylık asgari tutar (TL, isteğe bağlı)')} value={minAmount} onChange={(e) => setMinAmount(e.target.value)} helperText={t('Hesaplanan pay bunun altında kalırsa bu tutar yazılır.')} />
            </>
          ) : (
            <TextField size="small" label={t('Aylık tutar (TL)')} value={amount} onChange={(e) => setAmount(e.target.value)} error={!!amount && amt === null} />
          )}
          <Stack direction="row" spacing={1}>
            <TextField size="small" type="date" label={t('Geçerlilik başlangıcı')} value={validFrom} onChange={(e) => setValidFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
            <TextField size="small" type="date" label={t('Bitiş (isteğe bağlı)')} value={validTo} onChange={(e) => setValidTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} fullWidth />
          </Stack>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={m.isPending}>{t('Vazgeç')}</Button>
        <Button
          variant="contained"
          disabled={!ok || m.isPending}
          onClick={() =>
            m.mutate(
              { branchId, kind, name, basis, percent: basis === 'PERCENT_NET' ? pct : null, amount: basis === 'FIXED' ? amt : null, minAmount: basis === 'PERCENT_NET' ? min : null, validFrom, validTo: validTo || null },
              { onSuccess: onClose },
            )
          }
        >
          {t('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
