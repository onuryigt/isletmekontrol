/** Kart grubu formu, kart üretme ve bedelsiz bakiye pencereleri. */
import { Alert, Autocomplete, Button, Checkbox, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Stack, Switch, TextField, Typography } from '@mui/material';
import { type FormEvent, type ReactNode, useState } from 'react';

import { ErrorAlert } from '../../../../components/common';
import { useNarrowScreen } from '../../../../components/ResponsiveTable';
import { t } from '../../../../i18n';
import { parsePercent, parseTl, percentText, tlText } from '../../../../lib/corporate';
import { financeQs } from '../../../../lib/finance';
import { fmtMoney, fmtNumber } from '../../../../lib/format';
import { GIFT_BATCH_MAX, GIFT_INVALIDATE, GIFT_ROOT, type GiftBatch, type GiftGroup } from '../../../../lib/giftCards';
import { useAccountMutation, useOnce } from '../../../../lib/queries';
import { useRequestId } from '../../../../lib/requestId';
import { DayField, ExportButtons, MoneyField, todayKey } from '../common';

/** Tek form pencereli iskelet; `done` verilince form yerine sonuç görünür. */
export function FormDialog({ title, submitLabel, busy, disabled, error, done, onSubmit, onClose, children }: { title: string; submitLabel: string; busy: boolean; disabled?: boolean; error: unknown; done?: ReactNode; onSubmit(): void; onClose(): void; children: ReactNode }) {
  const submit = (e: FormEvent) => { e.preventDefault(); if (!busy && !disabled) onSubmit(); };
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="sm" fullScreen={useNarrowScreen()} aria-labelledby="gift-dialog-title">
      <DialogTitle id="gift-dialog-title" sx={{ overflowWrap: 'anywhere' }}>{title}</DialogTitle>
      <DialogContent>
        {done ?? <Stack component="form" id="gift-form" noValidate spacing={2} sx={{ pt: 1 }} onSubmit={submit}>{children}<ErrorAlert error={error} /></Stack>}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>{done ? t('Kapat') : t('Vazgeç')}</Button>
        {!done && <Button type="submit" form="gift-form" variant="contained" disabled={busy || disabled}>{busy ? t('Kaydediliyor…') : submitLabel}</Button>}
      </DialogActions>
    </Dialog>
  );
}

const whole = (v: string, max: number) => /^\d+$/.test(v.trim()) && Number(v) >= 1 && Number(v) <= max;

export function GroupDialog({ group: g, businessId, branches, smsEnabled, loadBonus, onClose }: { group: GiftGroup | null; businessId: string; branches: { id: string; name: string }[]; smsEnabled: boolean; loadBonus: boolean; onClose(): void }) {
  const [name, setName] = useState(g?.name ?? '');
  const [branchIds, setBranchIds] = useState(g?.branchIds ?? []);
  const [days, setDays] = useState(g?.validDays ? String(g.validDays) : '');
  const [sms, setSms] = useState(g?.smsRequired ?? false);
  const [daily, setDaily] = useState(g ? g.dailyAmount !== null : false);
  const [amount, setAmount] = useState(tlText(g?.dailyAmount));
  const [bonus, setBonus] = useState(g?.loadBonusBp ? percentText(g.loadBonusBp) : '');
  const save = useAccountMutation((api, body: object) => (g ? api.patch(`${GIFT_ROOT}/groups/${g.id}`, body) : api.post(`${GIFT_ROOT}/groups`, { businessId, ...body })), [...GIFT_INVALIDATE, 'pos-payment-methods']);
  const once = useOnce(save);
  const kurus = parseTl(amount);
  const bonusBp = Number(bonus.replace(',', '.')) === 0 ? 0 : parsePercent(bonus);
  const problem = !name.trim() ? t('Grubun adını yazın.')
    : days.trim() && !whole(days, 3650) ? t('Geçerlilik süresi 1 ile 3650 gün arasında olmalı.')
      : daily && (kurus === null || Number.isNaN(kurus)) ? t('Günlük tutarı yazın. Her gün sıfırlansın istiyorsanız 0 yazın.')
        : loadBonus && !daily && (bonusBp === null || Number.isNaN(bonusBp)) ? t('Yükleme bonusu 0 ile 100 arasında olmalı.') : null;
  const fixed = !!g?.cards;
  const options = [...branches, ...branchIds.filter((id) => !branches.some((b) => b.id === id)).map((id) => ({ id, name: t('Başka şube') }))];
  return (
    <FormDialog
      title={g ? t('Kart grubunu düzenle') : t('Kart grubu ekle')} submitLabel={t('Kaydet')} busy={save.isPending} disabled={!!problem} error={save.error} onClose={onClose}
      onSubmit={() => once({ name: name.trim(), branchIds, validDays: days.trim() ? Number(days) : null, smsRequired: sms, ...(fixed && !daily ? {} : { dailyAmount: daily ? kurus : null }), ...(loadBonus ? { loadBonusBp: daily ? 0 : bonusBp } : {}) }, onClose)}
    >
      <TextField autoFocus required label={t('Grup adı')} placeholder={t('ör. Yılbaşı hediye kartı')} value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 80 } }} />
      {options.length > 1 && (
        <Autocomplete multiple disableCloseOnSelect options={options} value={options.filter((b) => branchIds.includes(b.id))} getOptionLabel={(b) => b.name} getOptionKey={(b) => b.id} isOptionEqualToValue={(a, b) => a.id === b.id}
          onChange={(_, v) => setBranchIds(v.map((b) => b.id))} renderInput={(p) => <TextField {...p} label={t('Geçtiği şubeler')} helperText={t('Boş: işletmenin bütün şubeleri. Kart başka işletmede geçmez.')} />} />
      )}
      <TextField label={t('Geçerlilik süresi (gün)')} value={days} onChange={(e) => setDays(e.target.value)} helperText={t('Boş: süresiz. Yalnız bundan sonra üretilen kartlara uygulanır.')} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 4 } }} />
      <FormControlLabel control={<Checkbox checked={sms} disabled={!smsEnabled && !sms} onChange={(e) => setSms(e.target.checked)} />} label={t('Kartla ödemede kart sahibinin telefonuna gelen kod istensin')} />
      {!smsEnabled && <Typography variant="body2" color="text.secondary">{sms ? t('SMS gönderimi kapalı olduğu için bu kartlarla şu an ödeme alınamaz.') : t('SMS gönderimi bu hesapta kapalı.')}</Typography>}
      <FormControlLabel control={<Switch checked={daily} disabled={fixed} onChange={(e) => setDaily(e.target.checked)} />} label={t('Bakiye her gün yenilensin')} />
      {daily && <MoneyField label={t('Günlük tutar')} value={amount} onChange={setAmount} helperText={t('Kalan bakiye ertesi güne geçmez. Bu karta kasada para yüklenemez.')} />}
      {loadBonus && !daily && <TextField label={t('Yükleme bonusu (%)')} value={bonus} onChange={(e) => setBonus(e.target.value)} helperText={t('Kasada karta para yüklenince bu oranda bedelsiz bakiye de eklenir. Boş: bonus yok.')} slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 6 } }} />}
      {fixed && <Typography variant="body2" color="text.secondary">{t('Kartı olan grupta günlük bakiye açılıp kapatılamaz.')}</Typography>}
      {problem && name && <Typography variant="body2" color="error" role="alert">{problem}</Typography>}
    </FormDialog>
  );
}

/** Yeni kartların son günü: grubun süresi, süresiz ya da seçilen gün. */
export function useExpiry(g: GiftGroup) {
  const [own, setOwn] = useState(false);
  const [day, setDay] = useState('');
  const today = todayKey();
  const field = (
    <Stack spacing={1}>
      <FormControlLabel control={<Checkbox checked={own} onChange={(e) => setOwn(e.target.checked)} />} label={t('Son kullanma gününü kendim seçeceğim')} />
      {own ? <DayField label={t('Son gün')} value={day} onChange={setDay} min={today} required />
        : <Typography variant="body2" color="text.secondary">{g.validDays ? t('Kartlar grubun kuralıyla {n} gün geçerli olur.', { n: fmtNumber(g.validDays) }) : t('Kartlar süresiz olur.')}</Typography>}
    </Stack>
  );
  return { field, ok: !own || day >= today, body: own ? { expiresOn: day } : {} };
}

export function GenerateDialog({ group: g, businessId, onClose }: { group: GiftGroup; businessId: string; onClose(): void }) {
  const [count, setCount] = useState('');
  const [amount, setAmount] = useState('');
  const expiry = useExpiry(g);
  const requestId = useRequestId();
  const save = useAccountMutation((api, body: object) => api.post<GiftBatch>(`${GIFT_ROOT}/cards/generate`, { requestId: requestId(body), ...body }), GIFT_INVALIDATE);
  const once = useOnce(save);
  const kurus = parseTl(amount), n = Number(count);
  const done = save.data && (
    <Stack spacing={2}>
      <Alert severity="success">{t('{n} kart hazır.', { n: fmtNumber(save.data.count) })}{save.data.amount > 0 && ` ${t('Kartlara toplam {tutar} bedelsiz bakiye verildi.', { tutar: fmtMoney(save.data.amount) })}`}</Alert>
      <Typography>{t('Kartlara basılacak numaraları indirin:')}</Typography>
      <ExportButtons pdf name="hediye-kartlari" path={`${GIFT_ROOT}/cards/export${financeQs({ businessId, batchId: save.data.batchId })}`} />
    </Stack>
  );
  return (
    <FormDialog title={t('{ad}: kart üret', { ad: g.name })} submitLabel={t('Üret')} busy={save.isPending} error={save.error} done={done} onClose={onClose}
      disabled={!whole(count, GIFT_BATCH_MAX) || Number.isNaN(kurus) || !expiry.ok} onSubmit={() => once({ groupId: g.id, count: n, ...(kurus ? { amount: kurus } : {}), ...expiry.body })}>
      <TextField autoFocus required label={t('Kart sayısı')} value={count} onChange={(e) => setCount(e.target.value)} error={!!count && !whole(count, GIFT_BATCH_MAX)} helperText={t('Bir seferde en çok {n} kart.', { n: fmtNumber(GIFT_BATCH_MAX) })} slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 4 } }} />
      {g.dailyAmount === null ? <MoneyField label={t('Kart başına bedelsiz bakiye')} value={amount} onChange={setAmount} error={Number.isNaN(kurus)} helperText={t('Parayla satacağınız kartta boş bırakın; para kasada yüklenir.')} />
        : <Typography variant="body2">{t('Her karta günlük {tutar} tanımlanır.', { tutar: fmtMoney(g.dailyAmount) })}</Typography>}
      {expiry.field}
      {!!kurus && whole(count, GIFT_BATCH_MAX) && <Alert severity="info">{t('Toplam {tutar} bedelsiz bakiye verilecek.', { tutar: fmtMoney(kurus * n) })}</Alert>}
    </FormDialog>
  );
}

/** `card` verilirse yalnız o karta; verilmezse gruptaki kullanılabilir bütün kartlara. */
export function GrantDialog({ group: g, card, onClose, onSaved }: { group: { id: string; name: string }; card?: { id: string; label: string }; onClose(): void; onSaved?(b: GiftBatch): void }) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [minus, setMinus] = useState(false);
  const requestId = useRequestId();
  const save = useAccountMutation((api, body: object) => api.post<GiftBatch>(`${GIFT_ROOT}/cards/grant`, { requestId: requestId(body), ...body }), GIFT_INVALIDATE);
  const once = useOnce(save);
  const kurus = parseTl(amount);
  const done = save.data && (
    <Alert severity="success">
      {minus ? t('{tutar} karttan düşüldü.', { tutar: fmtMoney(-save.data.amount) }) : t('{n} karta toplam {tutar} verildi.', { n: fmtNumber(save.data.count), tutar: fmtMoney(save.data.amount) })}
      {!!save.data.skipped && ` ${t('Kapalı ya da süresi dolmuş {n} kart atlandı.', { n: fmtNumber(save.data.skipped) })}`}
    </Alert>
  );
  return (
    <FormDialog title={t('{ad}: bakiye ver', { ad: card?.label ?? g.name })} submitLabel={minus ? t('Bakiyeyi düş') : t('Bakiye ver')} busy={save.isPending} error={save.error} done={done} onClose={onClose}
      disabled={!kurus || Number.isNaN(kurus) || !note.trim()} onSubmit={() => once({ groupId: g.id, ...(card ? { cardIds: [card.id] } : {}), amount: minus ? -kurus! : kurus!, note: note.trim() }, onSaved)}>
      <Typography>{card ? t('Bedelsiz bakiyedir; kasaya para girmez.') : t('Gruptaki kullanımda olan bütün kartlara aynı tutar verilir. Bedelsiz bakiyedir; kasaya para girmez.')}</Typography>
      <MoneyField autoFocus required label={t('Kart başına tutar')} value={amount} onChange={setAmount} error={Number.isNaN(kurus)} />
      {card && <FormControlLabel control={<Checkbox checked={minus} onChange={(e) => setMinus(e.target.checked)} />} label={t('Bu tutarı karttan düş (yanlış verilen bakiye)')} />}
      <TextField required label={t('Neden')} placeholder={t('ör. Bayram hediyesi')} value={note} onChange={(e) => setNote(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
    </FormDialog>
  );
}
