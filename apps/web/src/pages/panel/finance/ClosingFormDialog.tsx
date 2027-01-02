import { cashDenominations } from '../../../lib/cashDenominations';
/**
 * Gün sonu kasa kapanışı formu: açılış kasası, banknot sayımı, kasadan ödenen
 * giderler, ödeme kalemlerinin beyanı ve devreden kasa. Dar ekranda tam ekran
 * açılır; alanlar alt alta dizilir.
 *
 * Kör beyan: kapanışı giren kişi sistem tutarını ve farkı görmez (sunucu
 * göndermez). Gören (finans görüntüleme ya da onay yetkisi) yazarken farkı
 * anlık izler.
 */
import { enterNext, SEQUENCE } from '../../../lib/enterNext';
import { useSafePost } from '../../../lib/safePost';
import DeleteIcon from '@mui/icons-material/DeleteOutline';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Divider,
  FormControlLabel,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useState } from 'react';

import { ApiError } from '../../../api/client';
import { ConfirmDialog, ErrorAlert, Loading } from '../../../components/common';
import { SectionCard, StatusBadge } from '../../../components/ui';
import {
  type Closing,
  type ClosingForm,
  CLOSING_STATUS_BADGE,
  closingSummary,
  denominationLabel,
  denominationTotal,
  diffLabel,
  FINANCE_INVALIDATE,
  kurusOf,
  signedKurusOf,
  tlInput,
  useClosingForm,
  VERDICT_BADGE,
} from '../../../lib/finance';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { useAccountMutation } from '../../../lib/queries';
import { OpeningDifference } from '../../pos/drawer/CountSummary';
import { MoneyField } from './common';
import { t as translate } from '../../../i18n';

interface SaveVars {
  submit: boolean;
  acknowledgeWarnings?: boolean;
}

const OPENING_HINT: Record<ClosingForm['opening']['source'], (f: ClosingForm) => string> = {
  PREVIOUS_CLOSING: (f) => translate('Önceki kapanışta ({tarih}) kasada bırakılan tutar önerildi.', { tarih: f.opening.previousDate ? fmtDate(f.opening.previousDate) : translate('önceki gün') }),
  COUNT_TEMPLATE: () => translate('Gün sonu sayım şablonundaki kasa avansı önerildi.'),
  NONE: () => translate('Gün başında kasada duran nakit.'),
};

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.5 }}>
      <Typography color="text.secondary">{label}</Typography>
      <Typography sx={{ fontWeight: strong ? 700 : 500, fontVariantNumeric: 'tabular-nums' }}>{value}</Typography>
    </Stack>
  );
}

/** Kapanışın kim tarafından, ne zaman girildiği ve onay durumu. */
function History({ c }: { c: Closing }) {
  const parts = [
    c.submittedAt && translate('{kisi} gönderdi ({zaman})', { kisi: c.submittedByName ?? translate('Bir kişi'), zaman: fmtDateTime(c.submittedAt) }),
    c.approvedAt && translate('{kisi} onayladı ({zaman})', { kisi: c.approvedByName ?? translate('Bir kişi'), zaman: fmtDateTime(c.approvedAt) }),
    c.status === 'REOPENED' && c.reopenedAt && translate('{kisi} yeniden açtı ({zaman})', { kisi: c.reopenedByName ?? translate('Bir kişi'), zaman: fmtDateTime(c.reopenedAt) }) + (c.reopenReason ? `: ${c.reopenReason}` : ''),
    c.staleOverrideReason && translate('Veri bayat uyarısına rağmen onaylandı: {staleOverrideReason}', { staleOverrideReason: c.staleOverrideReason }),
  ].filter(Boolean);
  if (!parts.length) return null;
  return (
    <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
      {parts.join(' · ')}
    </Typography>
  );
}

function FormBody({ form, onClose }: { form: ClosingForm; onClose(): void }) {
  const c = form.closing;
  const units = cashDenominations(form.denominations);
  // Tarihi bir sayımda artık seçilemeyen küpür varsa kayıtlı toplamı koru.
  const useTotal = !units.length || (c && (!c.denominations.length ||
    c.denominations.some(d => d.count > 0 && !units.includes(d.value))));
  const p = form.permissions;
  const editable = p.canWrite;
  const otherLines = form.lines.filter((l) => l.kind !== 'CASH');

  const [opening, setOpening] = useState(() => tlInput(c ? c.openingFloat : form.opening.amount));
  const [mode, setMode] = useState<'grid' | 'total'>(() => (useTotal ? 'total' : 'grid'));
  const [counts, setCounts] = useState<Record<number, string>>(() => Object.fromEntries((c?.denominations ?? []).filter(d => units.includes(d.value)).map((d) => [d.value, String(d.count)])));
  const [counted, setCounted] = useState(() => (c ? tlInput(c.countedCash) : ''));
  const [carry, setCarry] = useState(() => tlInput(c ? c.carryOver : form.opening.amount));
  const [declared, setDeclared] = useState<Record<string, string>>(() => Object.fromEntries(otherLines.map((l) => [l.lineId, c || l.declared ? tlInput(l.declared) : ''])));
  const [note, setNote] = useState(c?.note ?? '');
  const [countSessionId, setCountSessionId] = useState<string | null>(c?.countSessionId ?? null);
  const [asRevenue, setAsRevenue] = useState(form.revenueFromClosing);
  const [formError, setFormError] = useState<string | null>(null);
  const [pendingWarnings, setPendingWarnings] = useState<{ code: string; message: string }[] | null>(null);
  const [staleReason, setStaleReason] = useState<string | null>(null);
  const [reopenReason, setReopenReason] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  // Kasadan ödenen gider ekleme satırı.
  const [expCategory, setExpCategory] = useState('');
  const [expText, setExpText] = useState('');
  const [expAmount, setExpAmount] = useState('');
  const [expError, setExpError] = useState<string | null>(null);

  const countedKurus = mode === 'grid' ? denominationTotal(counts) : (kurusOf(counted) ?? 0);
  const openingKurus = kurusOf(opening) ?? 0;
  const carryKurus = kurusOf(carry) ?? 0;
  const recorded = new Map((c?.lines ?? []).map((l) => [l.lineId, l]));
  // Eksi beyan (önceki günün iadesi) yalnız kayıttaki tutarla ya da sistem tutarıyla aynıysa geçerlidir; sunucu da öyle bakar.
  // Kapanış henüz kaydedilmediyse kalemin sistem tutarı burada bilinmez, kararı sunucu verir.
  const lineAmount = (l: (typeof otherLines)[number]) => {
    const v = signedKurusOf(declared[l.lineId] ?? '');
    const known = v === null || v >= 0 || v === l.declared || (p.seesSystem && (!c || v === recorded.get(l.lineId)?.system));
    return known ? v : null;
  };
  const lineKurus = otherLines.map((l) => lineAmount(l) ?? 0);
  const summary = closingSummary({ openingFloat: openingKurus + (c?.cashAdjustment ?? 0), countedCash: countedKurus, carryOver: carryKurus, cashExpenses: form.cashExpensesTotal, otherLines: lineKurus });
  // Tutar değiştirilince kalemi artık bir kişi beyan etmiştir; sayılmadı işareti kalkar.
  const lineUndeclared = otherLines.map((l, i) => {
    const r = recorded.get(l.lineId);
    return r?.undeclared && lineKurus[i] === r.declared ? r.undeclared : 0;
  });
  const undeclaredTotal = lineUndeclared.reduce((a, b) => a + b, 0);
  const carried = p.seesSystem ? form.carriedCollections?.total : null;
  const liveDiff = form.system ? summary.declaredTotal - form.system.total - (carried ?? 0) : null;

  const save = useAccountMutation((api, vars: SaveVars) => {
    const denominations = mode === 'grid' ? units.map((value) => ({ value, count: Number(counts[value] ?? 0) || 0 })).filter((d) => d.count > 0) : [];
    return api.put<Closing>('/finance/closings', {
      branchId: form.branch.id,
      businessDate: form.businessDate,
      openingFloat: openingKurus,
      ...(denominations.length ? { denominations } : { countedCash: countedKurus }),
      carryOver: carryKurus,
      lines: otherLines.map((l, i) => ({ lineId: l.lineId, declared: lineKurus[i] })),
      note: note.trim() || null,
      countSessionId,
      submit: vars.submit,
      ...(vars.acknowledgeWarnings ? { acknowledgeWarnings: true } : {}),
      ...(form.canSaveAsRevenue ? { saveAsRevenue: asRevenue } : {}),
    });
  }, FINANCE_INVALIDATE);
  const approve = useAccountMutation((api, vars: { overrideStale?: boolean; reason?: string }) => api.post(`/finance/closings/${c!.id}/approve`, vars), FINANCE_INVALIDATE);
  const reopen = useAccountMutation((api, reason: string) => api.post(`/finance/closings/${c!.id}/reopen`, { reason }), FINANCE_INVALIDATE);
  const remove = useAccountMutation((api) => api.delete(`/finance/closings/${c!.id}`), FINANCE_INVALIDATE);
  const safe = useSafePost();
  const addExpense = useAccountMutation(
    (api, vars: { categoryId: string; description: string; amount: number }) =>
      safe.post(api, '/finance/expenses', {
        branchId: form.branch.id,
        categoryId: vars.categoryId,
        businessDate: form.businessDate,
        description: vars.description || null,
        amount: vars.amount,
        paymentMethod: 'CASH_REGISTER',
        fromClosing: true,
      }),
    FINANCE_INVALIDATE,
  );
  const removeExpense = useAccountMutation((api, id: string) => api.delete(`/finance/expenses/${id}`), FINANCE_INVALIDATE);

  const validate = (): string | null => {
    if (opening.trim() && kurusOf(opening) === null) return translate('Açılış kasası geçerli bir tutar olmalı.');
    if (mode === 'total' && kurusOf(counted) === null) return translate('Sayılan nakdi girin.');
    if (mode === 'grid' && Object.values(counts).some((t) => t.trim() && !/^\d+$/.test(t.trim()))) return translate('Banknot adetleri tam sayı olmalı.');
    if (carry.trim() && kurusOf(carry) === null) return translate('Devreden kasa geçerli bir tutar olmalı.');
    if (carryKurus > countedKurus) return translate('Devreden kasa, sayılan nakitten büyük olamaz.');
    const bad = otherLines.find((l) => (declared[l.lineId] ?? '').trim() && lineAmount(l) === null);
    if (bad) return translate('{name} için geçerli bir tutar girin.', { name: bad.name });
    return null;
  };

  const run = (vars: SaveVars) => {
    const err = validate();
    setFormError(err);
    setSaved(null);
    if (err) return;
    save.mutate(vars, {
      onSuccess: () => {
        setPendingWarnings(null);
        setSaved(vars.submit ? translate('Kapanış gönderildi.') : translate('Taslak kaydedildi.'));
        if (vars.submit && !p.seesSystem) onClose();
      },
      onError: (e) => {
        if (e instanceof ApiError && e.code === 'CLOSING_WARNINGS') {
          const list = (e.details as { warnings?: { code: string; message: string }[] } | undefined)?.warnings ?? [];
          setPendingWarnings(list.length ? list : [{ code: 'WARNING', message: e.message }]);
        }
      },
    });
  };

  const runApprove = (vars: { overrideStale?: boolean; reason?: string }) =>
    approve.mutate(vars, {
      onSuccess: () => setStaleReason(null),
      onError: (e) => {
        if (e instanceof ApiError && e.code === 'CLOSING_STALE_DATA' && staleReason === null) setStaleReason('');
      },
    });

  const submitExpense = () => {
    const amount = kurusOf(expAmount);
    if (!expCategory) return setExpError(translate('Gider kategorisini seçin.'));
    if (!amount) return setExpError(translate('Gider tutarını girin.'));
    setExpError(null);
    addExpense.mutate(
      { categoryId: expCategory, description: expText.trim(), amount },
      {
        onSuccess: () => {
          setExpText('');
          setExpAmount('');
        },
      },
    );
  };

  const saveError = save.error instanceof ApiError && save.error.code === 'CLOSING_WARNINGS' ? null : save.error;
  const approveError = approve.error instanceof ApiError && approve.error.code === 'CLOSING_STALE_DATA' && staleReason !== null ? null : approve.error;
  const editingSubmitted = c?.status === 'SUBMITTED';

  return (
    <>
      <DialogContent dividers sx={{ px: { xs: 2, sm: 3 } }}>
        <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mb: 1 }}>
          <StatusBadge status={CLOSING_STATUS_BADGE[c?.status ?? 'NOT_ENTERED']} label={c?.statusLabel ?? translate('Girilmedi')} />
          {c?.verdict && c.verdictLabel && <StatusBadge status={VERDICT_BADGE[c.verdict]} label={c.verdictLabel} />}
          {c?.systemChanged && <StatusBadge status="behind" label={translate('Gönderildikten sonra satış verisi değişti')} />}
        </Stack>
        {c && <History c={c} />}

        {form.warnings.map((w) => (
          <Alert key={w.code} severity={w.code === 'DAY_OPEN' || w.code === 'STALE_DATA' || w.code === 'POS_OFFLINE_QUEUE' || w.code === 'POS_CARD_UNMATCHED' ? 'warning' : 'info'} sx={{ mb: 1.5 }}>
            {w.message}
          </Alert>
        ))}
        {!editable && c?.status === 'APPROVED' && (
          <Alert severity="info" sx={{ mb: 1.5 }}>
            {translate('Bu kapanış onaylandı ve kilitlendi. Değiştirmek için önce yeniden açılmalı.')}
          </Alert>
        )}
        {!editable && c?.status !== 'APPROVED' && p.canSubmit && (
          <Alert severity="info" sx={{ mb: 1.5 }}>
            {c?.status === 'SUBMITTED' ? translate('Gönderilmiş kapanışı düzenleme yetkiniz yok.') : translate('Bu gün için kapanış giremezsiniz: en fazla 2 gün geriye girilebilir.')}
          </Alert>
        )}

        <Stack spacing={2}>
          <SectionCard title={translate('Açılış')} padding={2}>
            <MoneyField label={translate('Açılış kasası')} value={opening} onChange={setOpening} disabled={!editable} fullWidth helperText={OPENING_HINT[form.opening.source](form)} />
          </SectionCard>

          <SectionCard
            title={translate('Nakit sayımı')}
            padding={2}
            action={
              <ToggleButtonGroup size="small" exclusive value={mode} onChange={(_, v: 'grid' | 'total' | null) => {
                if (!v) return;
                if (v === 'total') setCounted(tlInput(countedKurus));
                if (v === 'grid' && countedKurus !== denominationTotal(counts)) {
                  if (!window.confirm(translate('Banknot dökümü ile yazdığınız toplam farklı. Banknot dökümündeki tutara dönülsün mü?'))) return;
                  setCountSessionId(null);
                }
                setMode(v);
              }} aria-label={translate('Sayım biçimi')} disabled={!editable}>
                <ToggleButton value="grid" disabled={!units.length}>{translate('Banknot dökümü')}</ToggleButton>
                <ToggleButton value="total">{translate('Toplam tutar')}</ToggleButton>
              </ToggleButtonGroup>
            }
          >
            {form.blindCount && (
              <Alert
                severity="info"
                sx={{ mb: 2 }}
                action={
                  editable && (
                    <Button
                      color="inherit"
                      size="small"
                      onClick={() => {
                        setMode('total');
                        setCounted(tlInput(form.blindCount!.countedCash));
                        setCountSessionId(form.blindCount!.sessionId);
                      }}
                    >
                      {translate('Bu tutarı kullan')}
                    </Button>
                  )
                }
              >
                {translate('Gün sonu sayımında {kisi} kasada {tutar} saydı.', { kisi: form.blindCount.countedByName ?? translate('personel'), tutar: fmtMoney(form.blindCount.countedCash) })}
                {countSessionId === form.blindCount.sessionId ? ' ' + translate('Bu kapanış o sayıma bağlı.') : ''}
              </Alert>
            )}
            {mode === 'grid' ? (
              <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)', md: 'repeat(4, 1fr)' }, gap: 1.5 }} role="group" aria-label={translate('Banknot ve madeni para adetleri')}>
                {units.map((value) => (
                  <TextField
                    key={value}
                    size="small"
                    label={denominationLabel(value)}
                    value={counts[value] ?? ''}
                    onChange={(e) => {
                      setCounts((s) => ({ ...s, [value]: e.target.value }));
                      setCountSessionId(null);
                    }}
                    disabled={!editable}
                    placeholder="0"
                    onKeyDown={enterNext}
                    slotProps={{ htmlInput: { inputMode: 'numeric', ...SEQUENCE, 'aria-label': translate('{denominationLabel} adedi', { denominationLabel: denominationLabel(value) }) }, inputLabel: { shrink: true } }}
                    helperText={Number(counts[value]) > 0 ? fmtMoney(value * Number(counts[value])) : ' '}
                  />
                ))}
              </Box>
            ) : (
              <MoneyField
                label={translate('Sayılan nakit')}
                value={counted}
                onChange={(v) => {
                  setCounted(v);
                  setCountSessionId(null);
                }}
                disabled={!editable}
                fullWidth
              />
            )}
            <Row label={translate('Sayılan nakit')} value={fmtMoney(countedKurus)} strong />
          </SectionCard>

          <SectionCard title={translate('Kasadan ödenen giderler')} subtitle={translate('Gün içinde kasadaki nakitten yapılan ödemeler. Nakit satış hesabına eklenir.')} padding={2}>
            {form.cashExpenses.length === 0 && (
              <Typography color="text.secondary" sx={{ mb: 1 }}>
                {translate('Bu gün kasadan ödenen gider yok.')}
              </Typography>
            )}
            {form.cashExpenses.map((e) => (
              <Stack key={e.id} direction="row" alignItems="center" spacing={1} sx={{ py: 0.5 }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography noWrap>{e.description || e.categoryName}</Typography>
                  <Typography variant="body2" color="text.secondary" noWrap>
                    {e.categoryName}
                    {e.createdByName ? ` · ${e.createdByName}` : ''}
                  </Typography>
                </Box>
                <Typography sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(e.amount)}</Typography>
                {e.canManage && c?.status !== 'APPROVED' && (
                  <IconButton size="small" aria-label={translate('{ad} giderini sil', { ad: e.description || e.categoryName })} onClick={() => removeExpense.mutate(e.id)} disabled={removeExpense.isPending}>
                    <DeleteIcon fontSize="small" />
                  </IconButton>
                )}
              </Stack>
            ))}
            {form.blindCount?.cashOuts.length ? (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                {translate('Gün sonu sayımında kasadan çıkan olarak yazılanlar: {liste}. Gider olarak eklemediyseniz aşağıdan ekleyin.', { liste: form.blindCount.cashOuts.map((o) => `${fmtMoney(o.amount)}${o.note ? ` (${o.note})` : ''}`).join(', ') })}
              </Typography>
            ) : null}
            {(p.canSubmit || p.canManageExpenses) && c?.status !== 'APPROVED' && form.expenseCategories.length > 0 && (
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} sx={{ mt: 1.5 }} role="group" aria-label={translate('Kasadan ödenen gider ekle')}>
                <TextField select size="small" label={translate('Kategori')} value={expCategory} onChange={(e) => setExpCategory(e.target.value)} sx={{ width: { xs: '100%', sm: 180 }, flexShrink: 0 }}>
                  {form.expenseCategories.map((k) => (
                    <MenuItem key={k.id} value={k.id}>
                      {k.name}
                    </MenuItem>
                  ))}
                </TextField>
                <TextField size="small" label={translate('Açıklama')} value={expText} onChange={(e) => setExpText(e.target.value)} sx={{ flex: 1 }} slotProps={{ htmlInput: { maxLength: 300 } }} />
                <MoneyField label={translate('Tutar')} value={expAmount} onChange={setExpAmount} sx={{ width: { sm: 140 } }} />
                <Button variant="outlined" onClick={submitExpense} disabled={addExpense.isPending}>
                  {translate('Gider ekle')}
                </Button>
              </Stack>
            )}
            {expError && (
              <Alert severity="error" sx={{ mt: 1 }}>
                {expError}
              </Alert>
            )}
            <ErrorAlert error={addExpense.error ?? removeExpense.error} />
            <Row label={translate('Kasadan ödenen toplam')} value={fmtMoney(form.cashExpensesTotal)} strong />
          </SectionCard>

          <SectionCard title={translate('Ödeme kalemleri')} subtitle={translate('Nakit dışındaki satışlar: POS gün sonu raporundaki tutarları girin.')} padding={2}>
            <Stack spacing={1.5}>
              {otherLines.map((l, i) => {
                const sys = recorded.get(l.lineId)?.system;
                const uncounted = lineUndeclared[i] !== 0 && lineUndeclared[i] === lineKurus[i];
                return (
                  <MoneyField
                    key={l.lineId}
                    label={l.archived ? translate('{name} (arşivli)', { name: l.name }) : l.name}
                    value={declared[l.lineId] ?? ''}
                    onChange={(v) => setDeclared((s) => ({ ...s, [l.lineId]: v }))}
                    disabled={!editable}
                    fullWidth
                    helperText={p.seesSystem && sys !== null && sys !== undefined ? translate('Sistemde {tutar} · {diffLabel}', { tutar: fmtMoney(sys), diffLabel: uncounted ? translate('Sayılmadı') : diffLabel(lineKurus[i] - sys, fmtMoney) }) : undefined}
                  />
                );
              })}
              {otherLines.length === 0 && <Typography color="text.secondary">{translate('Nakit dışında ödeme kalemi tanımlı değil.')}</Typography>}
            </Stack>
          </SectionCard>

          <SectionCard title={translate('Devreden kasa')} padding={2}>
            <MoneyField label={translate('Yarına kasada bırakılan')} value={carry} onChange={setCarry} disabled={!editable} fullWidth helperText={translate('Kalan nakit teslim edilen tutardır.')} />
          </SectionCard>

          <SectionCard title={translate('Özet')} padding={2}>
            {p.seesSystem && form.openingDifferences?.map((row) => <OpeningDifference key={row.sessionId} row={row} name={row.openedBy} />)}
            {!!c?.cashAdjustment && <Row label={translate('Satış dışı net kasa hareketi')} value={fmtMoney(c.cashAdjustment)} />}
            <Row label={translate('Nakit satış (sayılan − açılış + kasadan ödenen)')} value={fmtMoney(summary.cashDeclared)} />
            <Row label={translate('Diğer ödeme kalemleri')} value={fmtMoney(summary.otherDeclared)} />
            <Row label={translate('Beyan edilen toplam')} value={fmtMoney(summary.declaredTotal)} strong />
            {p.seesSystem && undeclaredTotal !== 0 && <Row label={translate('Beyanın sayılmayan kısmı')} value={fmtMoney(undeclaredTotal)} />}
            <Row label={translate('Teslim edilen nakit')} value={fmtMoney(summary.handedOver)} />
            {p.seesSystem && (
              <>
                <Divider sx={{ my: 1 }} />
                {form.system ? (
                  <>
                    <Row label={translate('Sistem toplamı ({sourceLabel})', { sourceLabel: form.system.sourceLabel })} value={fmtMoney(form.system.total)} />
                    {carried != null && <Row label={translate('Günler arası adisyon tahsilatı')} value={fmtMoney(carried)} />}
                    {form.system.unallocated !== 0 && <Row label={translate('Kaleme bağlanamayan satış')} value={fmtMoney(form.system.unallocated)} />}
                    <Row label={translate('Fark')} value={diffLabel(liveDiff, fmtMoney)} strong />
                    <Typography variant="body2" color="text.secondary">
                      {translate('Kabul edilen fark:')}{' '}{fmtMoney(form.tolerance)}.
                    </Typography>
                  </>
                ) : (
                  <Typography color="text.secondary">{translate('Bu gün için karşılaştırılacak satış verisi yok.')}</Typography>
                )}
              </>
            )}
            {!p.seesSystem && (
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                {translate('Sistem tutarı ve fark, kapanışı onaylayan yöneticiye gösterilir.')}
              </Typography>
            )}
          </SectionCard>

          {p.seesSystem && (
            <SectionCard title={translate('Paket servis (sistem)')} subtitle={translate('Bilgi için: bu iş gününde kapanan paket siparişleri. Kasa toplamına ve farka katılmaz.')} padding={2}>
              {form.deliveries?.length ? (
                <Stack spacing={0.5} role="list" aria-label={translate('Paket servis kanalları')}>
                  {form.deliveries.map((d) => (
                    <Box key={d.channel} role="listitem">
                      <Row label={translate('{label} · {count} sipariş', { label: d.label, count: d.count })} value={fmtMoney(d.total)} />
                      {d.online > 0 && (
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'right' }}>
                          {translate('Çevrim içi ödenen (kasaya girmez):')}{' '}{fmtMoney(d.online)}
                        </Typography>
                      )}
                      {d.cash !== undefined && (d.cash !== 0 || !!d.card) && (
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'right' }}>
                          {[d.cash !== 0 && `${translate('Kapıda nakit')}: ${fmtMoney(d.cash)}`, !!d.card && `${translate('Kapıda kart')}: ${fmtMoney(d.card)}`].filter(Boolean).join(' · ')}
                        </Typography>
                      )}
                      {d.net !== undefined && d.net !== d.total && (
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'right' }}>
                          {translate('Ciroya giren (ciro dışı ürünler hariç): {tutar}', { tutar: fmtMoney(d.net) })}
                        </Typography>
                      )}
                    </Box>
                  ))}
                </Stack>
              ) : (
                <Typography color="text.secondary">{translate('Bu gün için paket servis siparişi yok.')}</Typography>
              )}
            </SectionCard>
          )}

          <TextField label={translate('Not')} value={note} onChange={(e) => setNote(e.target.value)} disabled={!editable} multiline minRows={2} fullWidth slotProps={{ htmlInput: { maxLength: 500 } }} />
          {form.canSaveAsRevenue && editable && (
            <FormControlLabel
              control={<Checkbox checked={asRevenue} onChange={(e) => setAsRevenue(e.target.checked)} />}
              label={translate('Bu gün için kasa verisi yok: beyanı günün cirosu olarak kaydet')}
            />
          )}
        </Stack>

        {formError && (
          <Alert severity="error" sx={{ mt: 2 }}>
            {formError}
          </Alert>
        )}
        {saved && !formError && (
          <Alert severity="success" sx={{ mt: 2 }}>
            {saved}
          </Alert>
        )}
        <Box sx={{ mt: 2 }}>
          <ErrorAlert error={saveError ?? approveError ?? reopen.error ?? remove.error} />
        </Box>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1, px: { xs: 2, sm: 3 }, py: 1.5 }}>
        {c && <Button onClick={() => window.print()}>{translate('Kapanış fişini yazdır')}</Button>}
        {c && p.canDelete && c.status !== 'APPROVED' && (
          <Button color="error" onClick={() => setConfirmDelete(true)} sx={{ mr: 'auto' }}>
            {translate('Sil')}
          </Button>
        )}
        <Button onClick={onClose}>{translate('Kapat')}</Button>
        {c && p.canApprove && (c.status === 'SUBMITTED' || c.status === 'APPROVED') && (
          <Button onClick={() => setReopenReason('')} disabled={reopen.isPending}>
            {translate('Yeniden aç')}
          </Button>
        )}
        {editable && !editingSubmitted && (
          <Button variant="outlined" onClick={() => run({ submit: false })} disabled={save.isPending}>
            {translate('Taslak kaydet')}
          </Button>
        )}
        {editable && (
          <Button variant={c?.status === 'SUBMITTED' && p.canApprove ? 'outlined' : 'contained'} onClick={() => run({ submit: true })} disabled={save.isPending}>
            {editingSubmitted ? translate('Değişiklikleri kaydet') : translate('Say ve gönder')}
          </Button>
        )}
        {c?.status === 'SUBMITTED' && p.canApprove && (
          <Button variant="contained" onClick={() => runApprove({})} disabled={approve.isPending}>
            {translate('Onayla')}
          </Button>
        )}
      </DialogActions>

      <Dialog open={!!pendingWarnings} onClose={save.isPending ? undefined : () => setPendingWarnings(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{translate('Yine de gönderilsin mi?')}</DialogTitle>
        <DialogContent>
          {(pendingWarnings ?? []).map((w) => (
            <DialogContentText key={w.code} sx={{ mb: 1 }}>
              {w.message}
            </DialogContentText>
          ))}
          <DialogContentText>{translate('Satışlar tamamlanmadan gönderilen kapanışta fark çıkabilir.')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPendingWarnings(null)} disabled={save.isPending}>{translate('Vazgeç')}</Button>
          <Button variant="contained" onClick={() => run({ submit: true, acknowledgeWarnings: true })} disabled={save.isPending}>
            {translate('Yine de gönder')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={staleReason !== null} onClose={approve.isPending ? undefined : () => setStaleReason(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{translate('Satış verisi güncel değil')}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>{approve.error instanceof ApiError ? approve.error.message : translate('Yine de onaylamak için gerekçe yazın.')}</DialogContentText>
          <TextField label={translate('Gerekçe')} value={staleReason ?? ''} onChange={(e) => setStaleReason(e.target.value)} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setStaleReason(null)} disabled={approve.isPending}>{translate('Vazgeç')}</Button>
          <Button variant="contained" disabled={(staleReason ?? '').trim().length < 3 || approve.isPending} onClick={() => runApprove({ overrideStale: true, reason: (staleReason ?? '').trim() })}>
            {translate('Yine de onayla')}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={reopenReason !== null} onClose={reopen.isPending ? undefined : () => setReopenReason(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{translate('Kapanış yeniden açılsın mı?')}</DialogTitle>
        <DialogContent>
          <DialogContentText sx={{ mb: 2 }}>{translate('Kapanış düzeltilebilir duruma döner; giren kişiye bildirim gider.')}</DialogContentText>
          <TextField label={translate('Neden')} value={reopenReason ?? ''} onChange={(e) => setReopenReason(e.target.value)} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 300 } }} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReopenReason(null)} disabled={reopen.isPending}>{translate('Vazgeç')}</Button>
          <Button
            variant="contained"
            disabled={(reopenReason ?? '').trim().length < 3 || reopen.isPending}
            onClick={() => reopen.mutate((reopenReason ?? '').trim(), { onSuccess: () => setReopenReason(null) })}
          >
            {translate('Yeniden aç')}
          </Button>
        </DialogActions>
      </Dialog>

      <ConfirmDialog
        open={confirmDelete}
        title={translate('Kapanış silinsin mi?')}
        text={translate('Kapanış kalıcı olarak silinir; gün yeniden girilmedi görünür. Kasadan ödenen giderler silinmez.')}
        confirmLabel={translate('Sil')}
        danger
        busy={remove.isPending}
        error={remove.error}
        onConfirm={() => remove.mutate(undefined, { onSuccess: onClose })}
        onClose={() => setConfirmDelete(false)}
      />
    </>
  );
}

/** Bir şube-günün kapanış formu. */
export function ClosingFormDialog({ branchId, day, onClose }: { branchId: string; day: string; onClose(): void }) {
  const theme = useTheme();
  const narrow = useMediaQuery(theme.breakpoints.down('sm'));
  const form = useClosingForm(branchId, day);
  const data = form.data;
  return (
    <Dialog open onClose={onClose} fullScreen={narrow} maxWidth="md" fullWidth aria-labelledby="kapanis-baslik">
      <DialogTitle id="kapanis-baslik">
        {translate('Kasa kapanışı')}{data ? `: ${data.branch.name}, ${fmtDate(data.businessDate)}` : ''}
      </DialogTitle>
      {form.isPending && (
        <DialogContent>
          <Loading />
        </DialogContent>
      )}
      {form.isError && (
        <>
          <DialogContent>
            <ErrorAlert error={form.error} />
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>{translate('Kapat')}</Button>
          </DialogActions>
        </>
      )}
      {data && <FormBody key={`${data.branch.id}|${data.businessDate}|${data.closing?.id ?? 'yeni'}|${data.closing?.status ?? ''}`} form={data} onClose={onClose} />}
    </Dialog>
  );
}
