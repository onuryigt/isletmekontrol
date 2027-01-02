import DownloadIcon from '@mui/icons-material/Download';
import PrintIcon from '@mui/icons-material/Print';
import {
  Alert,
  Button,
  Card,
  CardContent,
  Checkbox,
  Chip,
  FormControlLabel,
  Grid,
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
import { useSearchParams } from 'react-router-dom';

import { EmptyState } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { StatTile } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { MERKEZ_INVALIDATE, monthRange, previousMonth, type StatementLine, statementCsv, todayLocal, useBalances, useStatement } from '../../../lib/franchiseOffice';
import { parseKurus } from '../../../lib/partyRelations';
import { useAccountMutation } from '../../../lib/queries';
import { CaseFiles } from '../finance/CaseFiles';
import { ReasonDialog } from '../finance/ledgerCommon';
import { t, withSign } from '../../../i18n';

export function StatementTab() {
  const [params, setParams] = useSearchParams();
  const balances = useBalances();
  const branches = balances.data?.rows ?? [];
  const branchId = params.get('sube') ?? branches[0]?.branchId ?? '';
  const def = monthRange(previousMonth(todayLocal()));
  const from = params.get('baslangic') ?? def.from;
  const to = params.get('bitis') ?? def.to;
  const set = (k: string, v: string) => {
    const next = new URLSearchParams(params);
    next.set(k, v);
    setParams(next, { replace: true });
  };
  const setMonth = (month: string) => {
    const r = monthRange(month);
    const next = new URLSearchParams(params);
    next.set('baslangic', r.from);
    next.set('bitis', r.to);
    setParams(next, { replace: true });
  };
  const months = [{ label: t('Bu ay'), month: todayLocal().slice(0, 7) }, { label: t('Geçen ay'), month: previousMonth(todayLocal()) }];
  const lastDay = branches.find((b) => b.branchId === branchId)?.lastEntryDate ?? null;
  const elsewhere = lastDay && (lastDay < from || lastDay > to) ? lastDay : null;
  const q = useStatement(branchId || undefined, from, to);
  const s = q.data;
  const [voiding, setVoiding] = useState<StatementLine | null>(null);
  const [note, setNote] = useState('');
  const [balance, setBalance] = useState('');
  const [wrong, setWrong] = useState<string[]>([]);
  // Başka şubeye ya da döneme geçince yarım kalan itiraz taşınmaz.
  const period = `${branchId}|${from}|${to}`;
  const [formOf, setFormOf] = useState(period);
  if (formOf !== period) {
    setFormOf(period);
    setNote('');
    setBalance('');
    setWrong([]);
  }
  const voidM = useAccountMutation((api, v: { id: string; reason: string }) => api.post(`/franchise-office/entries/${v.id}/void`, { reason: v.reason }), MERKEZ_INVALIDATE);
  const rich = !!s?.acceptsReportedBalance;
  const reported = balance.trim() ? parseKurus(balance) : null;
  const badBalance = !!balance.trim() && reported === null;
  const answer = useAccountMutation((api, v: { status: 'CONFIRMED' | 'DISPUTED' }) => api.put(`/franchise-office/branches/${branchId}/statement/answer`, { from, to, status: v.status, note: note.trim() || null, ...(rich && v.status === 'DISPUTED' ? { reportedBalance: reported, entryIds: wrong } : {}) }), MERKEZ_INVALIDATE);
  const lines = s?.lines ?? [];
  const marking = rich && !!s?.canAnswer;
  const toggle = (id: string) => setWrong((x) => (x.includes(id) ? x.filter((i) => i !== id) : [...x, id]));
  const markBox = (l: StatementLine) => <Checkbox checked={wrong.includes(l.id)} onChange={() => toggle(l.id)} slotProps={{ input: { 'aria-label': t('{description} hatalı', { description: l.description }) } }} />;

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} role="group" aria-label={t('Süzgeçler')}>
        <TextField select size="small" label={t('Şube')} value={branchId} onChange={(e) => set('sube', e.target.value)} sx={{ minWidth: 220 }}>
          {branches.map((b) => (
            <MenuItem key={b.branchId} value={b.branchId}>
              {b.branchName}
            </MenuItem>
          ))}
        </TextField>
        <TextField size="small" type="date" label={t('Başlangıç')} value={from} onChange={(e) => set('baslangic', e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <TextField size="small" type="date" label={t('Bitiş')} value={to} onChange={(e) => set('bitis', e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
        <Stack direction="row" spacing={1}>
          <Button startIcon={<DownloadIcon />} disabled={!s} onClick={() => s && saveBlob(new Blob([statementCsv(s)], { type: 'text/csv;charset=utf-8' }), `ekstre-${s.branch.name}-${from}-${to}.csv`)}>
            {t('CSV')}
          </Button>
          <Button startIcon={<PrintIcon />} disabled={!s} onClick={() => window.print()}>
            {t('Yazdır')}
          </Button>
        </Stack>
      </Stack>
      <Stack direction="row" spacing={1}>
        {months.map((m) => {
          const r = monthRange(m.month);
          const on = r.from === from && r.to === to;
          return <Chip key={m.month} label={m.label} color={on ? 'primary' : 'default'} variant={on ? 'filled' : 'outlined'} aria-pressed={on} onClick={() => setMonth(m.month)} sx={{ minHeight: { xs: 44, md: 32 } }} />;
        })}
      </Stack>
      {s && (
        <Grid container spacing={2}>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={t('Devir')} value={fmtMoney(s.opening)} note={fmtDate(s.from)} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={t('Dönem borcu')} value={fmtMoney(s.debit)} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={t('Dönem alacağı')} value={fmtMoney(s.credit)} />
          </Grid>
          <Grid size={{ xs: 6, md: 3 }}>
            <StatTile label={t('Kapanış bakiyesi')} value={fmtMoney(s.closing)} note={fmtDate(s.to)} />
          </Grid>
        </Grid>
      )}
      <ResponsiveTable
        label={t('Ekstre hareketleri')}
        rows={lines}
        rowKey={(l) => l.id}
        loading={q.isPending && !!branchId}
        error={q.error}
        onRetry={() => void q.refetch()}
        empty={<EmptyState title={t('Bu dönemde hareket yok')} text={elsewhere ? t('Son hareket {tarih} günü.', { tarih: fmtDate(elsewhere) }) : undefined} action={elsewhere ? <Button onClick={() => setMonth(elsewhere.slice(0, 7))}>{t('O ayı aç')}</Button> : undefined} />}
        card={(l) => ({
          title: l.description,
          subtitle: `${fmtDate(l.date)} · ${l.kindLabel}`,
          amount: l.debit ? fmtMoney(l.debit) : withSign('−', fmtMoney(l.credit)),
          tone: l.voided ? 'error' : undefined,
          badge: l.voided ? <Chip size="small" color="error" label={t('İptal|durum')} /> : l.disputed ? <Chip size="small" color="warning" label={t('Şube itiraz etti')} /> : undefined,
          fields: [l.reference ? { label: t('Belge'), value: l.reference } : null, { label: t('Bakiye'), value: l.balance === null ? '—' : fmtMoney(l.balance) }, { label: t('Yazan'), value: l.createdByName }, l.voidReason ? { label: t('İptal nedeni'), value: l.voidReason } : null],
          actions: s?.canManage && !l.voided && l.kind !== 'FEE_BILL' ? (
            <Button size="small" color="error" onClick={() => setVoiding(l)} aria-label={t('{description} hareketini iptal et', { description: l.description })}>
              {t('İptal et')}
            </Button>
          ) : marking && !l.voided ? (
            <FormControlLabel control={markBox(l)} label={t('Bu satır hatalı')} />
          ) : undefined,
        })}
      >
        <TableContainer component={Card}>
          <Table size="small" aria-label={t('Ekstre hareketleri')}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Tarih')}</TableCell>
                <TableCell>{t('Tür')}</TableCell>
                <TableCell>{t('Açıklama')}</TableCell>
                <TableCell>{t('Belge')}</TableCell>
                <TableCell align="right">{t('Borç')}</TableCell>
                <TableCell align="right">{t('Alacak')}</TableCell>
                <TableCell align="right">{t('Bakiye')}</TableCell>
                <TableCell align="right">{marking ? t('Hatalı') : ''}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {s && (
                <TableRow>
                  <TableCell>{fmtDate(s.from)}</TableCell>
                  <TableCell colSpan={5}>{t('Devir')}</TableCell>
                  <TableCell align="right">{fmtMoney(s.opening)}</TableCell>
                  <TableCell />
                </TableRow>
              )}
              {lines.map((l) => (
                <TableRow key={l.id} sx={{ opacity: l.voided ? 0.55 : 1 }}>
                  <TableCell>{fmtDate(l.date)}</TableCell>
                  <TableCell>{l.kindLabel}</TableCell>
                  <TableCell sx={{ textDecoration: l.voided ? 'line-through' : undefined }}>
                    {l.description}
                    {l.voided && (
                      <Typography variant="caption" display="block" color="error.main">
                        {t('İptal:')}{' '}{l.voidReason}
                      </Typography>
                    )}
                    {l.disputed && !l.voided && (
                      <Typography variant="caption" display="block" color="warning.main">
                        {t('Şube itiraz etti')}
                      </Typography>
                    )}
                  </TableCell>
                  <TableCell>{l.reference ?? ''}</TableCell>
                  <TableCell align="right">{l.debit ? fmtMoney(l.debit) : ''}</TableCell>
                  <TableCell align="right">{l.credit ? fmtMoney(l.credit) : ''}</TableCell>
                  <TableCell align="right">{l.balance === null ? '—' : fmtMoney(l.balance)}</TableCell>
                  <TableCell align="right">
                    {marking && !l.voided && markBox(l)}
                    {s?.canManage && !l.voided && l.kind !== 'FEE_BILL' && (
                      <Button size="small" color="error" onClick={() => setVoiding(l)} aria-label={t('{description} hareketini iptal et', { description: l.description })}>
                        {t('İptal et')}
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </ResponsiveTable>
      {s && (
        <Card variant="outlined" data-tour="merkez-mutabakat">
          <CardContent>
            <Stack spacing={1.5}>
              <Typography variant="subtitle1">{t('Şube mutabakatı')}</Typography>
              {s.ack ? (
                <Alert severity={s.ack.status === 'CONFIRMED' ? 'success' : 'warning'}>
                  {s.ack.status === 'CONFIRMED' ? t('Onaylandı') : t('İtiraz edildi')} · {s.ack.userName} · {fmtDateTime(s.ack.at)} · {t('yanıttaki bakiye {tutar}', { tutar: fmtMoney(s.ack.closingBalance) })}
                  {s.ack.note ? ` · “${s.ack.note}”` : ''}
                  {s.ack.changed && ' · ' + t('Yanıttan sonra bakiye değişti; yeniden yanıt isteyin.')}
                  {s.ack.reportedBalance != null && (
                    <div>{t('Şubenin hesabındaki bakiye {tutar}, ekstreden farkı {fark}', { tutar: fmtMoney(s.ack.reportedBalance), fark: fmtMoney(s.ack.difference ?? 0) })}</div>
                  )}
                  {!!s.ack.entryIds?.length && <div>{t('{n} satır hatalı bulundu; ekstrede işaretli.', { n: s.ack.entryIds.length })}</div>}
                </Alert>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  {t('Şube bu dönemin ekstresine henüz yanıt vermedi.')}
                </Typography>
              )}
              {rich && s.ack?.status === 'DISPUTED' && (s.canAnswer || !!s.ack.files?.length) && (
                <CaseFiles files={s.ack.files ?? []} base={`/franchise-office/branches/${branchId}/statement/files`} uploadQuery={`?from=${from}&to=${to}`} canAdd={s.canAnswer} canRemove={false} invalidate={MERKEZ_INVALIDATE} />
              )}
              {!s.canAnswer && (
                <Typography variant="body2" color="text.secondary">
                  {t('Ekstreye şubenin kendi yetkilisi yanıt verir; merkez kullanıcısı şube adına onaylayamaz ya da itiraz edemez.')}
                </Typography>
              )}
              {marking && (
                <>
                  <Typography variant="body2" color="text.secondary">
                    {t('İtiraz ederken hatalı satırları yukarıda işaretleyin, kendi hesabınızdaki bakiyeyi ya da nedenini yazın. Dosyayı itirazı kaydettikten sonra ekleyebilirsiniz.')}
                  </Typography>
                  <TextField
                    size="small"
                    label={t('Sizin hesabınızdaki bakiye (TL)')}
                    value={balance}
                    onChange={(e) => setBalance(e.target.value)}
                    error={badBalance}
                    helperText={badBalance ? t('Geçerli bir tutar yazın (ör. 250 ya da 99,90).') : reported !== null ? t('Ekstreden farkı {fark}', { fark: fmtMoney(reported - s.closing) }) : t('Merkez size borçluysa başına eksi koyun.')}
                    sx={{ maxWidth: 360 }}
                    slotProps={{ htmlInput: { inputMode: 'text' } }}
                  />
                  {wrong.length > 0 && <Typography variant="body2">{t('{n} satır hatalı işaretlendi', { n: wrong.length })}</Typography>}
                </>
              )}
              {s.canAnswer && <TextField size="small" label={rich ? t('Not') : t('Not (itirazda zorunlu)')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 1000 } }} />}
              {s.canAnswer && <Stack direction="row" spacing={1}>
                <Button variant="contained" color="success" disabled={answer.isPending || wrong.length > 0 || !!balance.trim()} onClick={() => answer.mutate({ status: 'CONFIRMED' })}>
                  {t('Ekstreyi onayla')}
                </Button>
                <Button variant="outlined" color="warning" disabled={answer.isPending || badBalance || !(note.trim() || (rich && (reported !== null || wrong.length > 0)))} onClick={() => answer.mutate({ status: 'DISPUTED' }, { onSuccess: () => { setNote(''); setBalance(''); setWrong([]); } })}>
                  {t('İtiraz et')}
                </Button>
              </Stack>}
              {answer.error ? <Alert severity="error">{(answer.error as Error).message}</Alert> : null}
            </Stack>
          </CardContent>
        </Card>
      )}
      <ReasonDialog
        open={!!voiding}
        title={t('Hareketi iptal et')}
        text={voiding?.groupId ? t('Bu hareket bir fişin parçası; fişin bütün satırları birlikte iptal edilir.') : t('Hareket silinmez; iptal edilmiş olarak ekstrede kalır.')}
        confirmLabel={t('İptal et')}
        danger
        busy={voidM.isPending}
        error={voidM.error}
        onConfirm={(reason) => voiding && voidM.mutate({ id: voiding.id, reason }, { onSuccess: () => setVoiding(null) })}
        onClose={() => setVoiding(null)}
      />
    </Stack>
  );
}
