import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, LinearProgress, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard } from '../../../components/ui';
import { fmtDateTime, fmtMoney, fmtNumber } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { useSession } from '../../../lib/session';
import { t as translate, tx, withSign } from '../../../i18n';

export interface Insights {
  totals: { members: number; archived: number; frozen: number; withBalance: number; balance: number; newMembers30: number; withEmail: number; verified: number; campaignReady: number; pendingAdjust: number };
  tiers: { name: string; members: number; balance: number }[];
  dormant: { days: number; members: number; balance: number };
  notes: { tone: 'info' | 'warning' | 'success'; text: string }[];
  programType: string | null;
  programActive: boolean;
  verifyEmail: boolean;
  adjustApprovalLimit: number | null;
  /** Eski sunucuda yok. */
  receiptClaim?: boolean;
  openFlags: number;
}
interface Flag {
  memberId: string; memberName: string; memberCode: string; rule: string; ruleLabel: string; windowKey: string;
  count: number; firstAt: string; lastAt: string; frozen: boolean;
  review: { status: 'CLEARED' | 'SUSPICIOUS'; note: string | null; by: string; at: string } | null;
}
interface AdjustRequest {
  id: string; memberName: string; memberCode: string; balance: number; /** Şubenin kendi programı; eski sunucuda ve ortak programda yok. */ programBranchName?: string | null; points: number; note: string; status: string;
  requestedByName: string; createdAt: string; decidedByName: string | null; decisionNote: string | null; mine: boolean;
}

export const CONTROL_KEYS = ['pos-loyalty-control', 'pos-loyalty-records', 'pos-loyalty', 'loyalty-members'];
const STATUS: Record<string, string> = { PENDING: tx('Onay bekliyor'), APPROVED: tx('Onaylandı'), REJECTED: tx('Reddedildi'), CANCELLED: tx('Geri çekildi') };

/** Bakiye birimi: damga ya da kuruş cinsinden puan. */
export const unitText = (n: number, type: string | null) => (type === 'STAMP' ? translate('{adet} damga', { adet: fmtNumber(n) }) : translate('{puan} puan', { puan: fmtMoney(n) }));

export function useLoyaltyInsights(businessId: string) {
  const { api, accountId } = useSession();
  return useQuery({
    queryKey: ['pos-loyalty-control', accountId, businessId, 'insights'],
    queryFn: () => api.get<Insights>('/pos-admin/loyalty/control/insights?businessId=' + businessId),
  });
}

/** Seviye (kademe) dağılımı: üye sayısı ve bekleyen bakiye. */
export function TierDistribution({ data }: { data: Insights }) {
  const max = Math.max(1, ...data.tiers.map((t) => t.members));
  return <Stack spacing={1} role="list" aria-label={translate('Kademe dağılımı')}>
    {data.tiers.map((t) => <Box key={t.name} role="listitem">
      <Stack direction="row" justifyContent="space-between" gap={1} flexWrap="wrap">
        <Typography variant="body2" fontWeight={600}>{t.name}</Typography>
        <Typography variant="body2" color="text.secondary">{translate('{uye} üye · {bakiye}', { uye: t.members, bakiye: unitText(t.balance, data.programType) })}</Typography>
      </Stack>
      <LinearProgress variant="determinate" value={(t.members / max) * 100} aria-label={translate('{kademe} kademesindeki üye oranı', { kademe: t.name })} sx={{ height: 8, borderRadius: 4 }} />
    </Box>)}
  </Stack>;
}

/** Kasada sadakat denetimi: içgörüler, uyarılar, dört göz onayı ve ayarlar. */
export function PosLoyaltyControl({ businessId }: { businessId: string }) {
  const insights = useLoyaltyInsights(businessId);
  if (insights.isPending) return <Loading />;
  if (!insights.data) return <ErrorAlert error={insights.error} />;
  const d = insights.data;
  return <Stack spacing={2}>
    <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: 'minmax(0,1fr)', md: 'repeat(2, minmax(0,1fr))' } }}>
      <SectionCard title={translate('Kademe dağılımı')} subtitle={translate('{members} etkin üye · {frozen} dondurulmuş', { members: d.totals.members, frozen: d.totals.frozen })}>
        {d.totals.members ? <TierDistribution data={d} /> : <Typography>{translate('Henüz üye yok.')}</Typography>}
      </SectionCard>
      <SectionCard title={translate('İçgörüler')} subtitle={translate('{gun} günden uzun gelmeyen: {members} üye', { gun: d.dormant.days, members: d.dormant.members })}>
        <Stack spacing={1}>
          {d.notes.length ? d.notes.map((n) => <Alert key={n.text} severity={n.tone}>{n.text}</Alert>) : <Typography>{translate('Şu an dikkat gerektiren bir durum yok.')}</Typography>}
        </Stack>
      </SectionCard>
    </Box>
    <AdjustRequests businessId={businessId} type={d.programType} />
    <Flags businessId={businessId} />
    <Controls key={JSON.stringify([businessId, d.programType])} businessId={businessId} data={d} />
    {d.receiptClaim !== undefined && d.programType && d.programType !== 'DISCOUNT' && <ReceiptClaimSetting businessId={businessId} on={d.receiptClaim} />}
  </Stack>;
}

function AdjustRequests({ businessId, type }: { businessId: string; type: string | null }) {
  const { api, accountId } = useSession();
  const [status, setStatus] = useState('PENDING');
  const [decide, setDecide] = useState<{ row: AdjustRequest; approve: boolean } | null>(null);
  const [note, setNote] = useState('');
  const list = useQuery({
    queryKey: ['pos-loyalty-control', accountId, businessId, 'requests', status],
    queryFn: () => api.get<{ items: AdjustRequest[] }>(`/pos-admin/loyalty/control/adjust-requests?businessId=${businessId}&status=${status}`),
  });
  const act = useAccountMutation((api, v: { id: string; approve: boolean; note: string }) =>
    api.post(`/pos-admin/loyalty/control/adjust-requests/${v.id}/${v.approve ? 'approve' : 'reject'}`, { businessId, note: v.note || undefined }), CONTROL_KEYS);
  const rows = list.data?.items ?? [];
  return <SectionCard title={translate('Bakiye düzeltme onayları')} subtitle={translate('Eşik üstü düzeltme, talep edenden başka bir yöneticinin onayıyla işlenir.')}
    action={<TextField select size="small" label={translate('Durum')} value={status} onChange={(e) => setStatus(e.target.value)} sx={{ minWidth: 150 }}>
      {['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'ALL'].map((s) => <MenuItem key={s} value={s}>{STATUS[s] ? translate(STATUS[s]) : translate('Tümü')}</MenuItem>)}
    </TextField>}>
    <ErrorAlert error={list.error ?? act.error} />
    {list.isPending ? <Loading /> : !rows.length ? <Typography>{status === 'PENDING' ? translate('Onay bekleyen düzeltme yok.') : translate('Bu durumda talep yok.')}</Typography> : <TableContainer>
      <Table size="small" aria-label={translate('Bakiye düzeltme talepleri')}>
        <TableHead><TableRow>
          <TableCell>{translate('Tarih')}</TableCell><TableCell>{translate('Üye')}</TableCell><TableCell align="right">{translate('Düzeltme')}</TableCell><TableCell>{translate('Gerekçe')}</TableCell>
          <TableCell>{translate('Talep eden')}</TableCell><TableCell>{translate('Durum')}</TableCell><TableCell>{translate('İşlemler|eylem')}</TableCell>
        </TableRow></TableHead>
        <TableBody>{rows.map((r) => <TableRow key={r.id}>
          <TableCell>{fmtDateTime(r.createdAt)}</TableCell>
          <TableCell>{r.memberName} · {r.memberCode}<Typography variant="caption" display="block">{translate('Bakiye {bakiye}', { bakiye: unitText(r.balance, type) })}{r.programBranchName ? ` · ${translate('{sube} programı', { sube: r.programBranchName })}` : ''}</Typography></TableCell>
          <TableCell align="right">{withSign(r.points > 0 ? '+' : '', unitText(r.points, type))}</TableCell>
          <TableCell>{r.note}</TableCell>
          <TableCell>{r.requestedByName}</TableCell>
          <TableCell>{STATUS[r.status] ? translate(STATUS[r.status]) : r.status}{r.decidedByName && <Typography variant="caption" display="block">{r.decidedByName}{r.decisionNote ? ' · ' + r.decisionNote : ''}</Typography>}</TableCell>
          <TableCell>{r.status === 'PENDING' && <Stack direction="row" gap={0.5} flexWrap="wrap">
            {!r.mine && <Button size="small" onClick={() => { setNote(''); setDecide({ row: r, approve: true }); }}>{translate('Onayla')}</Button>}
            <Button size="small" color="warning" onClick={() => { setNote(''); setDecide({ row: r, approve: false }); }}>{r.mine ? translate('Geri çek') : translate('Reddet')}</Button>
          </Stack>}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </TableContainer>}
    {decide && <Dialog open onClose={act.isPending ? undefined : () => setDecide(null)} fullWidth maxWidth="xs">
      <DialogTitle>{decide.approve ? translate('Düzeltmeyi onayla') : decide.row.mine ? translate('Talebi geri çek') : translate('Düzeltmeyi reddet')}</DialogTitle>
      <DialogContent>
        <Typography sx={{ mb: 2 }}>{decide.row.memberName}: {withSign(decide.row.points > 0 ? '+' : '', unitText(decide.row.points, type))} · {decide.row.note}</Typography>
        <TextField fullWidth label={translate('Not (isteğe bağlı)')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 300 } }} />
      </DialogContent>
      <DialogActions>
        <Button onClick={() => setDecide(null)} disabled={act.isPending}>{translate('Vazgeç')}</Button>
        <Button variant="contained" color={decide.approve ? 'primary' : 'warning'} disabled={act.isPending}
          onClick={() => act.mutate({ id: decide.row.id, approve: decide.approve, note: note.trim() }, { onSuccess: () => setDecide(null) })}>
          {decide.approve ? translate('Onayla') : decide.row.mine ? translate('Geri çek') : translate('Reddet')}
        </Button>
      </DialogActions>
    </Dialog>}
  </SectionCard>;
}

function Flags({ businessId }: { businessId: string }) {
  const { api, accountId } = useSession();
  const [state, setState] = useState<'open' | 'reviewed' | 'all'>('open');
  const [open, setOpen] = useState<Flag | null>(null);
  const list = useQuery({
    queryKey: ['pos-loyalty-control', accountId, businessId, 'flags', state],
    queryFn: () => api.get<{ items: Flag[] }>(`/pos-admin/loyalty/control/flags?businessId=${businessId}&state=${state}`),
  });
  const rows = list.data?.items ?? [];
  return <SectionCard title={translate('Şüpheli hareketler')} subtitle={translate('Son 30 gün; kurallar: hızlı art arda harcama, aynı gün çok kazanım, gece işlemi, eşik üstü düzeltme, art arda reddedilen kullanım.')}
    action={<TextField select size="small" label={translate('Gösterilen')} value={state} onChange={(e) => setState(e.target.value as typeof state)} sx={{ minWidth: 150 }}>
      <MenuItem value="open">{translate('İncelenmemiş')}</MenuItem><MenuItem value="reviewed">{translate('İncelenmiş')}</MenuItem><MenuItem value="all">{translate('Tümü')}</MenuItem>
    </TextField>}>
    <ErrorAlert error={list.error} />
    {list.isPending ? <Loading /> : !rows.length ? <Typography>{state === 'open' ? translate('İncelenmeyi bekleyen uyarı yok.') : translate('Uyarı yok.')}</Typography> : <TableContainer>
      <Table size="small" aria-label={translate('Sadakat uyarıları')}>
        <TableHead><TableRow><TableCell>{translate('Son işlem')}</TableCell><TableCell>{translate('Üye')}</TableCell><TableCell>{translate('Kural')}</TableCell><TableCell align="right">{translate('Adet')}</TableCell><TableCell>{translate('İnceleme')}</TableCell><TableCell>{translate('İşlemler|eylem')}</TableCell></TableRow></TableHead>
        <TableBody>{rows.map((f) => <TableRow key={f.memberId + f.rule + f.windowKey}>
          <TableCell>{fmtDateTime(f.lastAt)}</TableCell>
          <TableCell>{f.memberName} · {f.memberCode}{f.frozen && <Chip size="small" color="warning" label={translate('Dondurulmuş')} sx={{ ml: 1 }} />}</TableCell>
          <TableCell>{f.ruleLabel}</TableCell>
          <TableCell align="right">{f.count}</TableCell>
          <TableCell>{f.review ? <><Chip size="small" color={f.review.status === 'SUSPICIOUS' ? 'error' : 'success'} label={f.review.status === 'SUSPICIOUS' ? translate('Şüpheli') : translate('Sorun yok')} />
            <Typography variant="caption" display="block">{f.review.by}{f.review.note ? ' · ' + f.review.note : ''}</Typography></> : translate('Bekliyor')}</TableCell>
          <TableCell><Button size="small" onClick={() => setOpen(f)}>{translate('İncele')}</Button></TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </TableContainer>}
    {open && <ReviewDialog businessId={businessId} flag={open} close={() => setOpen(null)} />}
  </SectionCard>;
}

function ReviewDialog({ businessId, flag, close }: { businessId: string; flag: Flag; close(): void }) {
  const [note, setNote] = useState(flag.review?.note ?? '');
  const [reason, setReason] = useState('');
  const review = useAccountMutation((api, status: 'CLEARED' | 'SUSPICIOUS') => api.post('/pos-admin/loyalty/control/flags/review',
    { businessId, memberId: flag.memberId, rule: flag.rule, windowKey: flag.windowKey, status, note: note.trim() || undefined }), CONTROL_KEYS);
  const freeze = useAccountMutation((api) => api.post(`/pos-admin/loyalty/control/members/${flag.memberId}/${flag.frozen ? 'unfreeze' : 'freeze'}`,
    flag.frozen ? { businessId } : { businessId, reason: reason.trim() }), CONTROL_KEYS);
  return <Dialog open onClose={(review.isPending || freeze.isPending) ? undefined : close} fullWidth maxWidth="sm">
    <DialogTitle>{flag.memberName} · {flag.ruleLabel}</DialogTitle>
    <DialogContent>
      <Stack spacing={2} sx={{ mt: 1 }}>
        <Typography>{translate('{adet} işlem · {ilk} – {son}', { adet: flag.count, ilk: fmtDateTime(flag.firstAt), son: fmtDateTime(flag.lastAt) })}</Typography>
        <Typography variant="body2" color="text.secondary">{translate('Hareketleri "Hareketler" sekmesinde üye adıyla arayarak satır satır görebilirsiniz.')}</Typography>
        <TextField label={translate('İnceleme notu')} value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
        <Stack direction="row" gap={1} flexWrap="wrap">
          <Button variant="contained" color="success" disabled={review.isPending} onClick={() => review.mutate('CLEARED', { onSuccess: close })}>{translate('Sorun yok')}</Button>
          <Button variant="contained" color="error" disabled={review.isPending} onClick={() => review.mutate('SUSPICIOUS', { onSuccess: close })}>{translate('Şüpheli olarak işaretle')}</Button>
        </Stack>
        <Box sx={{ borderTop: 1, borderColor: 'divider', pt: 2 }}>
          {flag.frozen ? <Button color="warning" disabled={freeze.isPending} onClick={() => freeze.mutate(undefined, { onSuccess: close })}>{translate('Hesabın dondurmasını kaldır')}</Button> : <Stack spacing={1}>
            <Typography variant="body2">{translate('Hesabı dondurmak kazanımı ve harcamayı durdurur; bakiye korunur.')}</Typography>
            <TextField size="small" label={translate('Dondurma nedeni')} value={reason} onChange={(e) => setReason(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
            <Button color="warning" disabled={reason.trim().length < 3 || freeze.isPending} onClick={() => freeze.mutate(undefined, { onSuccess: close })}>{translate('Hesabı dondur')}</Button>
          </Stack>}
        </Box>
        <ErrorAlert error={review.error ?? freeze.error} />
      </Stack>
    </DialogContent>
    <DialogActions><Button onClick={close} disabled={review.isPending || freeze.isPending}>{translate('Kapat')}</Button></DialogActions>
  </Dialog>;
}

/** Kartını göstermeyi unutan müşteri kasaya dönmeden puanını alır. Fişi bulan da açabildiği için kapalı gelir. */
function ReceiptClaimSetting({ businessId, on }: { businessId: string; on: boolean }) {
  const save = useAccountMutation((api, receiptClaim: boolean) => api.put('/pos-admin/loyalty/control/receipt-claim', { businessId, receiptClaim }), CONTROL_KEYS);
  return <SectionCard title={translate('Fişten puan')}>
    <Stack spacing={1}>
      <FormControlLabel disabled={save.isPending} label={translate('Müşteri puanını fişinden alabilsin')}
        control={<Switch checked={save.isPending ? save.variables : on} onChange={(_, v) => save.mutate(v)} slotProps={{ input: { role: 'switch' } }} />} />
      <Typography variant="body2" color="text.secondary">{translate('Kartını göstermeyi unutan müşteri, fişindeki karekodu açıp puanını kendisi alır. Fiş şablonunda “Karekodla 30 gün dijital fiş” açık olmalıdır.')}</Typography>
      <Typography variant="body2" color="text.secondary">{translate('Hesap kapandıktan sonra 48 saat içinde, her fiş bir kez ve her üye günde bir fiş alabilir. Müşterisi belli olan ya da iade edilen fiş puan vermez.')}</Typography>
      <ErrorAlert error={save.error} />
    </Stack>
  </SectionCard>;
}

function Controls({ businessId, data }: { businessId: string; data: Insights }) {
  const stamp = data.programType === 'STAMP';
  const toInput = (v: number | null) => (v === null ? '' : String(stamp ? v : v / 100));
  const [limit, setLimit] = useState(toInput(data.adjustApprovalLimit));
  const save = useAccountMutation((api, adjustApprovalLimit: number | null) => api.put('/pos-admin/loyalty/control/settings', { businessId, adjustApprovalLimit }), CONTROL_KEYS);
  // Yalnız bilerek boşaltılan alan onayı kapatır. Hatalı girişi silme veya yuvarlama.
  const label = stamp ? translate('Onay gereken düzeltme (damga)') : translate('Onay gereken düzeltme (TL puan)');
  const input = limit.trim();
  const format = stamp ? /^\d+$/ : /^\d+(?:[.,]\d{1,2})?$/;
  const value = limit === '' ? null : format.test(input)
    ? Math.round(Number(input.replace(',', '.')) * (stamp ? 1 : 100))
    : NaN;
  const valid = value === null || (Number.isInteger(value) && value >= 1 && value <= 100_000_000);
  return <SectionCard title={translate('Denetim ayarları')}>
    <Stack spacing={1.5} sx={{ maxWidth: 420 }}>
      <TextField label={label} value={limit} error={!valid}
        helperText={valid
          ? translate('Bu değere ulaşan elle düzeltme ikinci yöneticinin onayını bekler. Boş bırakılırsa onay istenmez.')
          : stamp
            ? translate('{label} {min} ile {max} arasında bir tam sayı olmalı.', { label, min: 1, max: 100_000_000 })
            : translate('Geçerli bir tutar yazın (ör. 250 ya da 99,90).')}
        disabled={save.isPending || !data.programType}
        slotProps={{ htmlInput: { inputMode: stamp ? 'numeric' : 'decimal' } }}
        onChange={(e) => { save.reset(); setLimit(e.target.value); }} />
      <Box><Button variant="contained" disabled={!valid || !data.programType || save.isPending} onClick={() => save.mutate(value)}>{translate('Kaydet')}</Button></Box>
      {!data.programType && <Alert severity="info">{translate('Önce programı kurun.')}</Alert>}
      {save.isSuccess && <Alert severity="success">{translate('Denetim ayarı kaydedildi.')}</Alert>}
      <ErrorAlert error={save.error} />
    </Stack>
  </SectionCard>;
}
