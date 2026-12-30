/**
 * Şubenin kendi sadakat programı. Ayırmak o şubede kullanılan kartların
 * bakiyesini taşır, geri döndürmek toplar; ikisi de ön izlemedeki sayılar
 * onaylanarak yapılır ve hiçbir adımda puan silinmez.
 */
import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, MenuItem, Stack, Switch, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

import { ErrorAlert, Loading } from '../../../components/common';
import { ResponsiveTable } from '../../../components/ResponsiveTable';
import { SectionCard, StatusBadge } from '../../../components/ui';
import { t } from '../../../i18n';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtNumber } from '../../../lib/format';
import { balanceLabel, bpOf, FREQUENCY_LABEL, type Frequency, LOYALTY_INVALIDATE, type ProgramType, useLoyaltyQuery } from '../../../lib/loyalty';
import { type BranchPrograms, changedMove, type MovePreview, type OwnProgram, type PoolCount, useBranchPrograms } from '../../../lib/loyaltyPrograms';
import { useAccountMutation } from '../../../lib/queries';
import { unitLabel, useLoyaltyCurrency } from '../../../lib/loyaltyCurrency';
import { TiersCard } from './LoyaltyTiers';

type Row = BranchPrograms['items'][number];

const poolText = (type: ProgramType, p: PoolCount, currency?: string) => (type === 'DISCOUNT' ? t('{n} kart', { n: fmtNumber(p.cards) }) : t('{n} kart, {bakiye}', { n: fmtNumber(p.cards), bakiye: balanceLabel(type, p.balance, currency) }));

function MoveDialog({ row, type, onClose }: { row: Row; type: ProgramType; onClose(): void }) {
  const currency = useLoyaltyCurrency();
  const q = useLoyaltyQuery<MovePreview>('loyalty-move', `/loyalty/branch-programs/${row.branchId}/preview`);
  const qc = useQueryClient();
  // Arada satış olduysa sunucu yeni sayıyı döner; kişi onu görüp yeniden onaylar. Sayı yalnız o ön izleme için geçerlidir.
  const [moving, setMoving] = useState<{ count: PoolCount; at: number } | null>(null);
  const move = useAccountMutation((api, v: { action: 'split' | 'join'; confirm: PoolCount }) => api.post(`/loyalty/branch-programs/${row.branchId}/${v.action}`, { confirm: v.confirm }), LOYALTY_INVALIDATE);
  const p = q.isFetching && !move.isPending ? undefined : q.data;
  // Pencere açılırken istenen işlem değişmez; sunucu artık tersini öneriyorsa iş zaten yapılmıştır, hiçbir şey gönderilmez.
  const [split] = useState(!row.own);
  const done = !!p && (p.action === 'SPLIT') !== split;
  const refreshList = () => LOYALTY_INVALIDATE.forEach((k) => void qc.invalidateQueries({ queryKey: [k] }));
  useEffect(() => {
    if (done) refreshList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);
  const count = moving?.at === q.dataUpdatedAt ? moving.count : p?.moving;
  const submit = () =>
    p &&
    !done &&
    count &&
    move.mutate(
      { action: split ? 'split' : 'join', confirm: count },
      {
        onSuccess: onClose,
        onError: (e) => {
          const next = changedMove(e);
          if (next) return setMoving({ count: next, at: q.dataUpdatedAt });
          // Yanıt kaybolduysa işlem yapılmış olabilir: ön izleme ve liste yeniden okunur.
          refreshList();
          void q.refetch();
        },
      },
    );
  return (
    <Dialog open onClose={move.isPending ? undefined : onClose} maxWidth="sm" fullWidth aria-labelledby="move-title">
      <DialogTitle id="move-title" sx={{ overflowWrap: 'anywhere' }}>
        {split ? t('{sube} kendi programına ayrılsın mı?', { sube: row.branchName }) : t('{sube} ortak programa dönsün mü?', { sube: row.branchName })}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={1.5}>
          {q.isError ? <ErrorAlert error={q.error} onRetry={() => void q.refetch()} /> : !p && <Loading rows={2} />}
          {done && <Alert severity="info">{split ? t('Bu şube zaten kendi programına ayrılmış.') : t('Bu şube zaten ortak programda.')}</Alert>}
          {p && !done && count && (
            <>
              <Typography>{split ? t('Bu şubeye taşınacak: {ozet}', { ozet: poolText(type, count, currency) }) : t('Ortak programa eklenecek: {ozet}', { ozet: poolText(type, count, currency) })}</Typography>
              {split && !!p.staying?.cards && (
                <Alert severity="warning">
                  {type === 'DISCOUNT'
                    ? t('{n} kart başka şubede de kullanılmış; ortak programda kalır.', { n: fmtNumber(p.staying.cards) })
                    : t('Başka şubede de kullanılan kartlar ortak programda kalır: {ozet}. Bu kartlar {sube} şubesinde 0 ile başlar, eski bakiyelerini öteki şubelerde kullanır.', { ozet: poolText(type, p.staying, currency), sube: row.branchName })}
                </Alert>
              )}
              <Typography variant="body2" color="text.secondary">
                {split ? t('Kurallar ve kademeler bugünkü ortak programdan kopyalanır, sonra ayrı düzenlenir. Hiçbir puan silinmez.') : t('Şubedeki bakiyeler ortak bakiyelerle toplanır. Hiçbir puan silinmez; şubenin kendi kuralları biter.')}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {t('Taşıma sürerken üyeli satışlar kısa süre bekleyebilir; sakin bir saatte yapın.')}
              </Typography>
              {p.blocked && <Alert severity="info">{p.blocked.message}</Alert>}
            </>
          )}
          {!done && <ErrorAlert error={move.error} />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={move.isPending}>
          {done ? t('Kapat') : t('Vazgeç')}
        </Button>
        {!done && (
          <Button variant="contained" disabled={!p || !!p.blocked || move.isPending} onClick={submit}>
            {split ? t('Şubeyi ayır') : t('Ortak programa döndür')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

function RulesDialog({ row, own, type, businessId, onClose }: { row: Row; own: OwnProgram; type: ProgramType; businessId: string; onClose(): void }) {
  const currency = useLoyaltyCurrency();
  const [f, setF] = useState(() => ({
    active: own.active,
    name: own.name,
    stampThreshold: String(own.stampThreshold),
    stampReward: own.stampReward,
    earnRate: String(own.earnRateBp / 100).replace('.', ','),
    minSpend: own.minSpend ? tlInput(own.minSpend) : '',
    discountRate: String(own.discountRateBp / 100).replace('.', ','),
    discountCap: tlInput(own.discountCap),
    discountFrequency: own.discountFrequency,
    expiryDays: own.expiryDays ? String(own.expiryDays) : '',
  }));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const save = useAccountMutation((api, body: object) => api.put(`/loyalty/branch-programs/${row.branchId}`, body), LOYALTY_INVALIDATE);
  const set = (patch: Partial<typeof f>) => {
    setSaved(false);
    setF((x) => ({ ...x, ...patch }));
  };
  const submit = () => {
    const name = f.name.trim();
    if (!name) return setError(t('Programın adını yazın.'));
    const minSpend = f.minSpend.trim() ? kurusOf(f.minSpend) : 0;
    if (minSpend === null) return setError(t('En az harcama tutarı geçersiz.'));
    const expiryDays = f.expiryDays.trim() ? Number(f.expiryDays) : null;
    if (expiryDays !== null && (expiryDays < 7 || expiryDays > 3650)) return setError(t('Süre dolumu 7 ile 3650 gün arasında olmalı.'));
    const body: Record<string, unknown> = { name, active: f.active, minSpend, expiryDays };
    if (type === 'STAMP') {
      const n = Number(f.stampThreshold);
      if (n < 2 || n > 100) return setError(t('Ödül için damga sayısı 2 ile 100 arasında olmalı.'));
      if (!f.stampReward.trim()) return setError(t('Ödülü yazın (ör. bir kahve).'));
      Object.assign(body, { stampThreshold: n, stampReward: f.stampReward.trim() });
    } else if (type === 'POINTS') {
      const bp = bpOf(f.earnRate);
      if (bp === null || bp > 5_000) return setError(t('Puan oranı %0,01 ile %50 arasında olmalı.'));
      body.earnRateBp = bp;
    } else {
      const bp = bpOf(f.discountRate);
      if (bp === null || bp > 10_000) return setError(t('İndirim oranı %0,01 ile %100 arasında olmalı.'));
      const cap = f.discountCap.trim() ? kurusOf(f.discountCap) : null;
      if (f.discountCap.trim() && !cap) return setError(t('En çok indirim tutarı geçersiz.'));
      Object.assign(body, { discountRateBp: bp, discountCap: cap, discountFrequency: f.discountFrequency });
    }
    setError(null);
    save.mutate(body, { onSuccess: () => setSaved(true) });
  };
  const busy = save.isPending;
  return (
    <Dialog open onClose={busy ? undefined : onClose} maxWidth="md" fullWidth aria-labelledby="branch-rules-title">
      <DialogTitle id="branch-rules-title" sx={{ overflowWrap: 'anywhere' }}>
        {t('{sube}: sadakat programı', { sube: row.branchName })}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label={t('Program adı')} value={f.name} onChange={(e) => set({ name: e.target.value })} disabled={busy} required slotProps={{ htmlInput: { maxLength: 80 } }} />
          {type === 'STAMP' && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label={t('Ödül için damga')} value={f.stampThreshold} onChange={(e) => set({ stampThreshold: e.target.value.replace(/\D/g, '') })} disabled={busy} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 3 } }} />
              <TextField label={t('Ödül')} value={f.stampReward} onChange={(e) => set({ stampReward: e.target.value })} disabled={busy} fullWidth slotProps={{ htmlInput: { maxLength: 80 } }} />
            </Stack>
          )}
          {type === 'POINTS' && <TextField label={t('Puan oranı (%)')} value={f.earnRate} onChange={(e) => set({ earnRate: e.target.value })} disabled={busy} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 6 } }} />}
          {type === 'DISCOUNT' && (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <TextField label={t('İndirim oranı (%)')} value={f.discountRate} onChange={(e) => set({ discountRate: e.target.value })} disabled={busy} fullWidth slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 6 } }} />
              <TextField label={unitLabel(t('En çok indirim (TL)'), currency)} value={f.discountCap} onChange={(e) => set({ discountCap: e.target.value })} disabled={busy} fullWidth helperText={t('Boş: sınırsız.')} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }} />
              <TextField select label={t('Kullanım sıklığı')} value={f.discountFrequency} onChange={(e) => set({ discountFrequency: e.target.value as Frequency })} disabled={busy} fullWidth>
                {(Object.keys(FREQUENCY_LABEL) as Frequency[]).map((k) => (
                  <MenuItem key={k} value={k}>
                    {t(FREQUENCY_LABEL[k])}
                  </MenuItem>
                ))}
              </TextField>
            </Stack>
          )}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <TextField label={unitLabel(t('En az harcama (TL)'), currency)} value={f.minSpend} onChange={(e) => set({ minSpend: e.target.value })} disabled={busy} fullWidth helperText={t('Altındaki alışveriş sayılmaz. Boş: sınır yok.')} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 14 } }} />
            <TextField label={t('Süre dolumu (gün)')} value={f.expiryDays} onChange={(e) => set({ expiryDays: e.target.value.replace(/\D/g, '') })} disabled={busy} fullWidth helperText={t('Son hareketten bu kadar gün sonra bakiye düşer. Boş: süresiz.')} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 4 } }} />
          </Stack>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between" alignItems={{ sm: 'center' }}>
            <FormControlLabel control={<Switch checked={f.active} onChange={(e) => set({ active: e.target.checked })} disabled={busy} />} label={f.active ? t('Program etkin: puan verilir ve ödül kullanılır') : t('Program kapalı')} />
            <Button variant="contained" onClick={submit} disabled={busy}>
              {t('Programı kaydet')}
            </Button>
          </Stack>
          {error && <Alert severity="error">{error}</Alert>}
          {saved && <Alert severity="success">{t('Program kaydedildi.')}</Alert>}
          <ErrorAlert error={save.error} />
          {type !== 'STAMP' && <TiersCard businessId={businessId} branchId={row.branchId} />}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t('Kapat')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

export function BranchProgramsCard({ businessId }: { businessId: string }) {
  const currency = useLoyaltyCurrency();
  const q = useBranchPrograms(businessId);
  const [moving, setMoving] = useState<Row | null>(null);
  const [editing, setEditing] = useState<Row | null>(null);
  const label = t('Şubeye özel program');
  if (q.isPending) return <SectionCard title={label}><Loading rows={2} /></SectionCard>;
  if (q.isError) return <SectionCard title={label}><ErrorAlert error={q.error} onRetry={() => void q.refetch()} /></SectionCard>;
  const d = q.data;
  const rows = d.items.filter((r) => !r.archived || r.own);
  // Tek şubeli işletmede ayrılacak bir şey yoktur.
  if (rows.length < 2 && !rows.some((r) => r.own)) return null;
  const type = d.programType;
  // Puan ve indirimde oran kademeden gelebilir; burada yalnız programın oranını yazmak yanıltırdı.
  const rule = (o: OwnProgram) => (type === 'STAMP' ? ` · ${t('{n} damgada {odul}', { n: o.stampThreshold, odul: o.stampReward })}` : '');
  const program = (r: Row) => (r.own ? `${r.own.name}${rule(r.own)}` : t('Ortak program ({ad})', { ad: d.programName }));
  const actions = (r: Row) => (
    <Stack direction="row" useFlexGap flexWrap="wrap" justifyContent="flex-end">
      {r.own && (
        <Button size="small" sx={{ minHeight: 44 }} aria-label={t('{sube}: programı düzenle', { sube: r.branchName })} onClick={() => setEditing(r)}>
          {t('Düzenle')}
        </Button>
      )}
      {d.canMove && (
        <Button size="small" sx={{ minHeight: 44 }} aria-label={r.own ? t('{sube}: ortak programa döndür', { sube: r.branchName }) : t('{sube}: kendi programına ayır', { sube: r.branchName })} onClick={() => setMoving(r)}>
          {r.own ? t('Geri döndür') : t('Ayır')}
        </Button>
      )}
    </Stack>
  );
  const off = (r: Row) => r.own && !r.own.active && <StatusBadge status="locked" label={t('Program kapalı')} />;
  return (
    <SectionCard title={label} subtitle={t('Ayrılan şubenin satışı yalnız kendi programına yazılır. Üye işletmede tektir, o şubede ayrı bakiyesi olur.')}>
      <ResponsiveTable
        label={label}
        rows={rows}
        rowKey={(r) => r.branchId}
        card={(r) => ({ title: r.branchName, subtitle: program(r), badge: off(r) || undefined, fields: [!!r.own && { label: t('Bakiye'), value: poolText(type, r.own, currency) }], actions: actions(r) })}
      >
        <TableContainer>
          <Table size="small" aria-label={label}>
            <TableHead>
              <TableRow>
                <TableCell>{t('Şube')}</TableCell>
                <TableCell>{t('Program|sadakat')}</TableCell>
                <TableCell>{t('Bakiye')}</TableCell>
                <TableCell />
              </TableRow>
            </TableHead>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.branchId}>
                  <TableCell sx={{ fontWeight: 600, overflowWrap: 'break-word' }}>{r.branchName}</TableCell>
                  <TableCell sx={{ overflowWrap: 'anywhere' }}>
                    {program(r)} {off(r)}
                  </TableCell>
                  <TableCell>{r.own ? poolText(type, r.own, currency) : '–'}</TableCell>
                  <TableCell align="right">{actions(r)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </ResponsiveTable>
      {moving && <MoveDialog key={moving.branchId} row={moving} type={type} onClose={() => setMoving(null)} />}
      {editing?.own && <RulesDialog key={editing.branchId} row={editing} own={editing.own} type={type} businessId={businessId} onClose={() => setEditing(null)} />}
    </SectionCard>
  );
}
