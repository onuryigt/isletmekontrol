/**
 * Satış ekranında cariye yazılan borcun panelden tahsili: açık adisyonlar tek tek seçilir, bir kısmı da kapatılabilir.
 * Yalnız kasaya girmeyen para alınır; nakit ve kart kasadan. Sözleşme: docs/sozlesme/cari-adisyon-secimi.md §7
 */
import { Alert, Box, Button, Card, Checkbox, Chip, FormControlLabel, Grid, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useRef, useState } from 'react';

import { ApiError } from '../../../api/client';
import { ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatTile } from '../../../components/ui';
import { t } from '../../../i18n';
import { accountPath, type AccountSheet, COLLECTION_INVALIDATE, type CollectionBody, type CollectionResult, MAX_PICKS, type OpenTicket, spread } from '../../../lib/accountCollection';
import { kurusOf, tlInput } from '../../../lib/finance';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { type PosStatementRow, useStatement } from '../../../lib/ledger';
import { useAccountMutation } from '../../../lib/queries';
import { answerLost } from '../../../lib/safePost';
import { newOpId } from '../../pos/posApi';
import { MoneyField } from './common';
import { NUM, ReasonDialog } from './ledgerCommon';

const touch = { minHeight: 44 };
const ticketName = (r: { ticketNumber: number | null }) => (r.ticketNumber === null ? t('Adisyonsuz borç') : `#${r.ticketNumber}`);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/** "#42 kapandı", "#41: 200 TL kaldı", "50 TL avans kaldı". */
function resultText(r: CollectionResult) {
  const parts = (r.matching?.tickets ?? []).map((x) => (x.closed ? t('{fis} kapandı', { fis: ticketName(x) }) : t('{fis}: {tutar} kaldı', { fis: ticketName(x), tutar: fmtMoney(x.remaining) })));
  if (r.matching?.advance) parts.push(t('{tutar} avans kaldı', { tutar: fmtMoney(r.matching.advance) }));
  return parts.join(' · ');
}

function TicketLine({ row, order, part, disabled, onToggle }: { row: OpenTicket; order: number; part: number; disabled: boolean; onToggle(on: boolean): void }) {
  const notes = [
    fmtDate(row.at.slice(0, 10)),
    row.paid > 0 && t('Borç {borc}, ödenen {odenen}', { borc: fmtMoney(row.amount), odenen: fmtMoney(row.paid) }),
    row.due < row.remaining && t('{tutar} eski tahsilatla karşılanmış görünüyor', { tutar: fmtMoney(row.remaining - row.due) }),
    order >= 0 && part > 0 && part < row.due && t('Bu tahsilattan {tutar}', { tutar: fmtMoney(part) }),
  ].filter(Boolean).join(' · ');
  return (
    <Box component="li" sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1, borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0 } }}>
      <FormControlLabel
        sx={{ flex: 1, minWidth: 0, m: 0, py: 0.5, minHeight: 48 }}
        control={<Checkbox checked={order >= 0} disabled={disabled} onChange={(_, on) => onToggle(on)} slotProps={{ input: { 'aria-label': t('{fis} seç, {tutar}', { fis: ticketName(row), tutar: fmtMoney(row.due) }) } }} />}
        label={
          <Box sx={{ minWidth: 0 }}>
            <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
              <Typography variant="body2" fontWeight={600}>{ticketName(row)}</Typography>
              {order >= 0 && <Chip size="small" label={t('{n}. sıra', { n: order + 1 })} />}
              {row.overdue && <Chip size="small" color="error" variant="outlined" label={t('{n} gün gecikti', { n: row.overdueDays })} />}
            </Stack>
            <Typography variant="caption" color="text.secondary" component="p">{notes}</Typography>
          </Box>
        }
      />
      <Typography variant="body2" fontWeight={600} sx={NUM}>{fmtMoney(row.due)}</Typography>
    </Box>
  );
}

function CollectForm({ sheet, path, onDone, onStale }: { sheet: AccountSheet; path: string; onDone(message: string): void; onStale(): void }) {
  // İkinci dokunuş ekran yenilenmeden gelebilir; tek istek gider.
  const sending = useRef(false);
  const [ids, setIds] = useState<string[]>([]);
  const [amount, setAmount] = useState('');
  const [discount, setDiscount] = useState('');
  const [method, setMethod] = useState(sheet.methods[0]?.key ?? '');
  const [note, setNote] = useState('');
  const [advanceOk, setAdvanceOk] = useState(false);
  const [dropped, setDropped] = useState(false);
  /** Yanıtı kaybolan istek: sonucu öğrenilene kadar form kilitli kalır, yeniden gönderilirse aynı kimlikle gider. */
  const [lost, setLost] = useState<{ body: CollectionBody; missing: boolean } | null>(null);
  const collect = useAccountMutation((api, body: CollectionBody) => api.post<CollectionResult>(`${path}/collect`, body), COLLECTION_INVALIDATE);
  const check = useAccountMutation((api, id: string) => api.get<{ recorded: boolean; net?: number; reversed?: boolean }>(`${path.replace(/[^/]+$/, '')}requests/${id}`), COLLECTION_INVALIDATE);

  const debt = Math.max(0, -sheet.totals.balance);
  const busy = collect.isPending || check.isPending;
  const locked = busy || !!lost;
  // Seçilen adisyon bu arada kapandıysa yazılan tutar başka borca gitmesin: seçim, tutar ve indirim birlikte silinir.
  if (!locked && ids.some((id) => !sheet.items.some((r) => r.id === id && r.due > 0))) {
    setIds([]);
    setAmount('');
    setDiscount('');
    setAdvanceOk(false);
    setDropped(true);
  }
  const picked = ids.flatMap((id) => sheet.items.find((r) => r.id === id) ?? []);
  const pickedDue = picked.reduce((a, r) => a + r.due, 0);
  const value = kurusOf(amount) ?? 0;
  const cut = discount.trim() ? kurusOf(discount) : 0;
  const tickets = picked.length ? spread(picked, value) : [];
  const advance = picked.length ? 0 : Math.max(0, value - debt);
  /** Para alınmadan silinen borç. */
  const wipe = !!sheet.fullDiscount && value > 0 && cut === value;
  const problem =
    cut === null ? t('İndirim tutarı geçersiz.')
      : value > 0 && tickets === null ? t('Tutar seçilen adisyonlardan fazla. Tutarı azaltın ya da başka adisyon seçin.')
        : value > 0 && cut >= value && !wipe ? t('İndirim tutardan küçük olmalı.')
          : cut > 0 && value > debt ? t('İndirimli tahsilat borcu aşamaz.')
            : null;

  const choose = (next: string[]) => {
    setIds(next);
    setDropped(false);
    const due = next.reduce((a, id) => a + (sheet.items.find((r) => r.id === id)?.due ?? 0), 0);
    setAmount(due ? tlInput(Math.min(due, debt || due)) : '');
    setDiscount('');
    setAdvanceOk(false);
    collect.reset();
  };
  const finish = (message: string) => {
    setLost(null);
    choose([]);
    setNote('');
    onDone(message);
  };
  const send = (body: CollectionBody) => {
    if (sending.current) return;
    sending.current = true;
    // Önceki tahsilatın başarı iletisi yeni isteğin sonucu sanılmasın.
    onDone('');
    collect.mutate(body, {
      onSettled: () => { sending.current = false; },
      onSuccess: (r) => finish([!r.net ? t('Borç silindi, para alınmadı.') : r.duplicate ? t('Tahsilat daha önce kaydedilmiş: {tutar}', { tutar: fmtMoney(r.net) }) : t('{tutar} tahsil edildi', { tutar: fmtMoney(r.net) }), resultText(r)].filter(Boolean).join(' · ')),
      onError: (e) => {
        onStale();
        if (answerLost(e)) return setLost({ body, missing: false });
        // Kesin ret: hiçbir şey yazılmadı. Liste yenilenir, seçim ve tutar yeniden onaylatılır.
        setLost(null);
        if (e instanceof ApiError && e.status === 409) {
          setIds([]);
          setAmount('');
          setDiscount('');
        }
      },
    });
  };
  const submit = () => {
    if (!value || problem || !tickets || !method || (wipe && !note.trim())) return;
    send({ clientRequestId: newOpId(), amount: value, ...(cut ? { discount: cut } : {}), method, ...(note.trim() ? { note: note.trim() } : {}), expectedBalance: sheet.totals.balance, tickets });
  };
  const ask = () => {
    if (!lost) return;
    check.mutate(lost.body.clientRequestId, {
      onSuccess: (r) => (r.recorded ? finish(r.reversed ? t('Tahsilat kaydedilmiş, sonra geri alınmış.') : r.net === 0 ? t('Borç silindi, para alınmadı.') : t('Tahsilat kaydedilmiş: {tutar}', { tutar: fmtMoney(r.net ?? 0) })) : setLost({ ...lost, missing: true })),
    });
  };
  const allDue = sheet.items.filter((r) => r.due > 0);
  return (
    <Stack spacing={2}>
      {sheet.items.length > 0 && (
        <Box>
          <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
            <Typography variant="body2" color="text.secondary">{picked.length ? t('{n} adisyon seçildi: {tutar}', { n: picked.length, tutar: fmtMoney(pickedDue) }) : t('Seçmezseniz en eski borçtan başlanır.')}</Typography>
            {allDue.length > 1 && <Button sx={touch} disabled={locked} onClick={() => choose(picked.length ? [] : allDue.slice(0, MAX_PICKS).map((r) => r.id))}>{picked.length ? t('Seçimi temizle') : t('Tümünü seç')}</Button>}
          </Stack>
          {sheet.truncated && <Alert severity="info" sx={{ mb: 1 }}>{t('Yalnız en eski {n} borç gösteriliyor; toplamlar tamdır.', { n: sheet.items.length })}</Alert>}
          <Card variant="outlined" component="ul" aria-label={t('Açık adisyonlar')} sx={{ listStyle: 'none', m: 0, p: 0, maxHeight: 420, overflowY: 'auto' }}>
            {sheet.items.map((r) => {
              const order = ids.indexOf(r.id);
              return <TicketLine key={r.id} row={r} order={order} part={tickets?.find((x) => x.id === r.id)?.amount ?? 0} disabled={locked || r.due <= 0 || (order < 0 && ids.length >= MAX_PICKS)} onToggle={(on) => choose(on ? [...ids, r.id] : ids.filter((x) => x !== r.id))} />;
            })}
          </Card>
        </Box>
      )}
      <Grid container spacing={2}>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}><MoneyField label={t('Tutar')} value={amount} onChange={(v) => { setAmount(v); setAdvanceOk(false); setDropped(false); }} disabled={locked} required fullWidth /></Grid>
        {sheet.canDiscount && <Grid size={{ xs: 12, sm: 6, md: 3 }}><MoneyField label={t('İndirim (isteğe bağlı)')} value={discount} onChange={setDiscount} disabled={locked} helperText={wipe ? t('Para alınmaz, borcun bu kısmı silinir. Nedenini nota yazın.') : cut && value > cut ? t('Alınacak para: {tutar}', { tutar: fmtMoney(value - cut) }) : t('Tutarın içindedir, borcu kapatır.')} fullWidth /></Grid>}
        <Grid size={{ xs: 12, sm: 6, md: 3 }}>
          <TextField select size="small" label={t('Yöntem')} value={method} onChange={(e) => setMethod(e.target.value)} disabled={locked} helperText={t('Nakit ve kart kasadan alınır.')} fullWidth>
            {sheet.methods.map((m) => <MenuItem key={m.key} value={m.key}>{m.label}</MenuItem>)}
          </TextField>
        </Grid>
        <Grid size={{ xs: 12, sm: 6, md: 3 }}><TextField size="small" label={t('Not')} required={wipe} value={note} onChange={(e) => setNote(e.target.value)} disabled={locked} slotProps={{ htmlInput: { maxLength: 200 } }} fullWidth /></Grid>
      </Grid>
      {dropped && !lost && <Alert severity="warning">{t('Seçtiğiniz adisyon bu arada kapandı. Adisyonu ve tutarı yeniden seçin.')}</Alert>}
      {/* Sonuç belirsizken borç arkada kapanmış olabilir; form kilitliyken tutar uyarısı yanıltır. */}
      {problem && !lost && <Alert severity="warning">{problem}</Alert>}
      {!problem && advance > 0 && <FormControlLabel sx={touch} control={<Checkbox checked={advanceOk} disabled={locked} onChange={(_, on) => setAdvanceOk(on)} />} label={t('Borçtan fazla olan {tutar} avans olarak kalsın', { tutar: fmtMoney(advance) })} />}
      {lost ? (
        <Alert severity="warning">
          <Typography variant="body2">{lost.missing ? t('Bu tahsilat kayıtlarda yok. Yeniden gönderebilir ya da vazgeçebilirsiniz; aynı tahsilat iki kez yazılmaz.') : t('Yanıt alınamadı, tahsilatın sonucu bilinmiyor. Parayı yeniden girmeden önce sonucu kontrol edin.')}</Typography>
          <ErrorAlert error={check.error} />
          <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
            <Button variant="contained" sx={touch} disabled={busy} onClick={ask}>{t('Sonucu kontrol et')}</Button>
            {lost.missing && <Button variant="outlined" sx={touch} disabled={busy} onClick={() => send(lost.body)}>{t('Yeniden gönder')}</Button>}
            {lost.missing && <Button sx={touch} disabled={busy} onClick={() => { setLost(null); choose([]); }}>{t('Vazgeç')}</Button>}
          </Stack>
        </Alert>
      ) : (
        <>
          <ErrorAlert error={collect.error} />
          <Box><Button variant="contained" sx={touch} disabled={locked || !value || !!problem || !method || (advance > 0 && !advanceOk) || (wipe && !note.trim())} onClick={submit}>{collect.isPending ? t('Kaydediliyor…') : wipe ? t('Borcu sil') : t('Tahsil et')}</Button></Box>
        </>
      )}
    </Stack>
  );
}

/** Panelden alınabilen türden, bu şubede alınmış son tahsilatlar; yanlış girilen buradan geri alınır. */
function RecentCollections({ partyId, sheet, path, branchName, onDone }: { partyId: string; sheet: AccountSheet; path: string; branchName: string; onDone(message: string): void }) {
  const [from] = useState(() => daysAgo(30));
  const st = useStatement(partyId, { from, side: 'RECEIVABLE' });
  const [undo, setUndo] = useState<PosStatementRow | null>(null);
  const reverse = useAccountMutation((api, v: { id: string; reason: string }) => api.post<{ duplicate?: boolean }>(`${path}/collections/${v.id}/reverse`, { reason: v.reason }), COLLECTION_INVALIDATE);
  const labels = sheet.methods.map((m) => m.label);
  const rows = (st.data?.pos?.rows ?? []).filter((r) => r.kind === 'COLLECTION' && r.credit >= 0 && !r.debit && r.branchName === branchName && labels.includes(r.methodLabel ?? '')).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 10);
  if (st.error) return <ErrorAlert error={st.error} onRetry={() => void st.refetch()} />;
  if (!rows.length) return null;
  return (
    <SectionCard title={t('Son tahsilatlar')} subtitle={t('Son 30 günde bu şubede kasaya girmeden alınanlar. Hepsi Cari ekstre sekmesinde.')}>
      <Box component="ul" aria-label={t('Son tahsilatlar')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {rows.map((r) => (
          <Box component="li" key={r.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.5, minHeight: 48, borderTop: 1, borderColor: 'divider', '&:first-of-type': { borderTop: 0 } }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{[r.methodLabel, r.note].filter(Boolean).join(' · ')}</Typography>
              <Typography variant="caption" color="text.secondary">{[fmtDateTime(r.createdAt), r.byName].filter(Boolean).join(' · ')}</Typography>
            </Box>
            <Typography variant="body2" sx={{ ...NUM, ...(r.reversed ? { textDecoration: 'line-through' } : {}) }}>{fmtMoney(r.credit)}</Typography>
            {r.reversed ? <Chip size="small" label={t('Geri alındı|tahsilat')} /> : sheet.canReverseCollection && <Button color="error" sx={touch} aria-label={r.credit ? t('{tutar} tahsilatını geri al', { tutar: fmtMoney(r.credit) }) : t('Silinen borcu geri al')} onClick={() => { reverse.reset(); setUndo(r); }}>{t('Geri al')}</Button>}
          </Box>
        ))}
      </Box>
      {undo && (
        <ReasonDialog
          open
          danger
          title={t('Tahsilat geri alınsın mı?')}
          text={!undo.credit ? t('Silinen borç geri gelir, kapattığı adisyonlar yeniden açılır.') : t('{tutar} tahsilat iptal olur, kapattığı adisyonlar yeniden açılır. Parayı müşteriye iade etmek size kalır.', { tutar: fmtMoney(undo.credit) })}
          confirmLabel={t('Tahsilatı geri al')}
          busy={reverse.isPending}
          error={reverse.error}
          onClose={() => setUndo(null)}
          onConfirm={(reason) => reverse.mutate({ id: undo.id, reason: reason.slice(0, 200) }, { onSuccess: (r) => { setUndo(null); onDone(r.duplicate ? t('Bu tahsilat zaten geri alınmış.') : t('Tahsilat geri alındı.')); } })}
        />
      )}
    </SectionCard>
  );
}

export function PartyCollectTab({ partyId, archived, sheet, error, branches, branchId, onBranch, onRetry }: { partyId: string; archived: boolean; sheet: AccountSheet | undefined; error: unknown; branches: { id: string; name: string }[]; branchId: string; onBranch(id: string): void; onRetry(): void }) {
  const [notice, setNotice] = useState('');
  const path = accountPath(branchId, partyId);
  const match = useAccountMutation((api) => api.post<{ matched: number }>(`${path}/match`, {}), COLLECTION_INVALIDATE);
  const idle = sheet ? sheet.totals.advance + sheet.totals.unmatched : 0;
  return (
    <Stack spacing={2}>
      {branches.length > 1 && (
        <TextField select size="small" label={t('Parayı alan şube')} value={branchId} onChange={(e) => { setNotice(''); match.reset(); onBranch(e.target.value); }} sx={{ maxWidth: { sm: 320 } }}>
          {branches.map((b) => <MenuItem key={b.id} value={b.id}>{b.name}</MenuItem>)}
        </TextField>
      )}
      {!!notice && <Alert severity="success" onClose={() => setNotice('')}>{notice}</Alert>}
      <ErrorAlert error={error} onRetry={onRetry} />
      {!sheet && !error && <Loading />}
      {sheet && (
        <>
          <Grid container spacing={2}>
            <Grid size={{ xs: 6, md: 3 }}><StatTile label={t('Veresiye borcu')} value={fmtMoney(Math.max(0, -sheet.totals.balance))} note={t('Faturalı hesaptan ayrıdır')} /></Grid>
            <Grid size={{ xs: 6, md: 3 }}><StatTile label={t('Açık adisyonlar')} value={String(sheet.items.length)} note={sheet.items.some((r) => r.overdue) ? t('Vadesi geçen: {tutar}', { tutar: fmtMoney(sheet.items.filter((r) => r.overdue).reduce((a, r) => a + r.due, 0)) }) : t('Vadesi geçen yok')} /></Grid>
            {sheet.totals.advance > 0 && <Grid size={{ xs: 6, md: 3 }}><StatTile label={t('Avans')} value={fmtMoney(sheet.totals.advance)} note={t('Borca bağlanmamış para')} /></Grid>}
          </Grid>
          {idle > 0 && sheet.items.length > 0 && (
            <Alert severity="info" action={<Button color="inherit" sx={touch} disabled={match.isPending} onClick={() => match.mutate(undefined, { onSuccess: (r) => setNotice(t('{tutar} açık adisyonlara bağlandı.', { tutar: fmtMoney(r.matched) })) })}>{t('Borca bağla')}</Button>}>
              {t('Müşterinin önceden ödediği {tutar} duruyor. Yeni para istemeden önce açık adisyonlara bağlayın; bakiye değişmez.', { tutar: fmtMoney(idle) })}
            </Alert>
          )}
          <ErrorAlert error={match.error} />
          {archived ? (
            <Alert severity="info">{t('Bu kart arşivde: tahsilat girilemez.')}</Alert>
          ) : (
            <SectionCard title={t('Tahsilat al')} subtitle={t('Bu para hiçbir kasaya girmez; o iş gününün cari tahsilatında görünür.')}>
              <CollectForm key={branchId} sheet={sheet} path={path} onDone={setNotice} onStale={onRetry} />
            </SectionCard>
          )}
          <RecentCollections partyId={partyId} sheet={sheet} path={path} branchName={branches.find((b) => b.id === branchId)?.name ?? ''} onDone={setNotice} />
        </>
      )}
    </Stack>
  );
}
