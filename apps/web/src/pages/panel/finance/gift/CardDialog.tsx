/** Kart ayrıntısı: sahibi, son günü, kapatma, kayıp kartın yerine yeni numara, bakiye verme ve hareketleri. */
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { type FormEvent, useState } from 'react';

import { ErrorAlert, Loading } from '../../../../components/common';
import { useNarrowScreen } from '../../../../components/ResponsiveTable';
import { StatusBadge } from '../../../../components/ui';
import { t } from '../../../../i18n';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../../lib/format';
import { cardNo, GIFT_INVALIDATE, GIFT_KIND, GIFT_ROOT, GIFT_STATE, type GiftCard, useGiftMovements } from '../../../../lib/giftCards';
import { useAccountMutation, useOnce } from '../../../../lib/queries';
import { DayField, todayKey } from '../common';
import { FormDialog, GrantDialog } from './GroupDialogs';

type Patch = Partial<{ holderName: string | null; phone: string | null; expiresOn: string | null; blocked: boolean; blockedReason: string | null; number: string }>;
type Sub = 'grant' | 'block' | 'replace';

function useCardSave(card: GiftCard, onSaved: (c: GiftCard) => void) {
  const save = useAccountMutation((api, body: Patch) => api.patch<GiftCard>(`${GIFT_ROOT}/cards/${card.id}`, body), GIFT_INVALIDATE);
  const once = useOnce(save);
  return { save, send: (body: Patch, then?: () => void) => once(body, (c) => { onSaved(c); then?.(); }) };
}

function History({ businessId, cardId }: { businessId: string; cardId: string }) {
  const [page, setPage] = useState(1);
  const q = useGiftMovements({ businessId, cardId, page });
  if (q.isPending) return <Loading />;
  if (!q.data) return <ErrorAlert error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data.total) return <Typography color="text.secondary">{t('Bu kartta henüz hareket yok.')}</Typography>;
  return (
    <Stack spacing={1}>
      <Stack component="ul" aria-label={t('Kart hareketleri')} sx={{ listStyle: 'none', p: 0, m: 0 }}>
        {q.data.items.map((m) => (
          <Stack component="li" key={m.id} direction="row" spacing={1} justifyContent="space-between" sx={{ py: 1, borderBottom: 1, borderColor: 'divider' }}>
            <Box sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>
              <Typography>{t(GIFT_KIND[m.kind])}{m.ticketNumber ? ` · #${m.ticketNumber}` : ''}{m.reversed ? ` · ${t('geri alındı')}` : ''}</Typography>
              <Typography variant="body2" color="text.secondary">{[fmtDateTime(m.createdAt), m.byName, m.note].filter(Boolean).join(' · ')}</Typography>
            </Box>
            <Box sx={{ textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
              <Typography>{fmtMoney(m.amount)}</Typography>
              <Typography variant="body2" color="text.secondary">{t('Kalan {tutar}', { tutar: fmtMoney(m.balanceAfter) })}</Typography>
            </Box>
          </Stack>
        ))}
      </Stack>
      {q.data.total > q.data.pageSize && (
        <Stack direction="row" spacing={1} alignItems="center">
          <Button disabled={page === 1} onClick={() => setPage(page - 1)}>{t('Önceki')}</Button>
          <Typography variant="body2">{page} / {Math.ceil(q.data.total / q.data.pageSize)}</Typography>
          <Button disabled={page * q.data.pageSize >= q.data.total} onClick={() => setPage(page + 1)}>{t('Sonraki')}</Button>
        </Stack>
      )}
    </Stack>
  );
}

function InfoForm({ card: c, onSaved }: { card: GiftCard; onSaved(c: GiftCard): void }) {
  const [name, setName] = useState(c.holderName ?? '');
  const [phone, setPhone] = useState(c.phone ?? '');
  const [until, setUntil] = useState(c.expiresOn ?? '');
  // Sunucu telefonu tek biçime çevirir; alan kayıttaki hâlini gösterir.
  const { save, send } = useCardSave(c, (x) => { setName(x.holderName ?? ''); setPhone(x.phone ?? ''); setUntil(x.expiresOn ?? ''); onSaved(x); });
  const body: Patch = {
    ...(name.trim() !== (c.holderName ?? '') ? { holderName: name.trim() || null } : {}),
    ...(phone.trim() !== (c.phone ?? '') ? { phone: phone.trim() || null } : {}),
    ...(until !== (c.expiresOn ?? '') ? { expiresOn: until || null } : {}),
  };
  const dirty = Object.keys(body).length > 0;
  return (
    <Stack component="form" noValidate spacing={2} onSubmit={(e: FormEvent) => { e.preventDefault(); if (dirty) send(body); }}>
      <TextField size="small" label={t('Kart sahibi')} value={name} onChange={(e) => setName(e.target.value)} slotProps={{ htmlInput: { maxLength: 120 } }} />
      <TextField size="small" type="tel" label={t('Telefon')} value={phone} onChange={(e) => setPhone(e.target.value)} helperText={t('SMS koduyla harcanan kartta kod bu numaraya gider.')} slotProps={{ htmlInput: { maxLength: 30 } }} />
      <Stack direction="row" spacing={1} alignItems="center">
        <DayField label={t('Son gün')} value={until} onChange={setUntil} min={todayKey()} />
        {until ? <Button onClick={() => setUntil('')}>{t('Süresiz yap')}</Button> : <Typography variant="body2" color="text.secondary">{t('Süresiz')}</Typography>}
      </Stack>
      <ErrorAlert error={save.error} />
      {save.isSuccess && !dirty && <Typography role="status" variant="body2" color="success.main">{t('Kaydedildi.')}</Typography>}
      <Box><Button type="submit" variant="contained" disabled={!dirty || save.isPending}>{save.isPending ? t('Kaydediliyor…') : t('Kaydet')}</Button></Box>
    </Stack>
  );
}

function BlockDialog({ card, onSaved, onClose }: { card: GiftCard; onSaved(c: GiftCard): void; onClose(): void }) {
  const [reason, setReason] = useState('');
  const { save, send } = useCardSave(card, onSaved);
  return (
    <FormDialog title={t('Kart kapatılsın mı?')} submitLabel={t('Kartı kapat')} busy={save.isPending} error={save.error} onClose={onClose} onSubmit={() => send({ blocked: true, blockedReason: reason.trim() || null }, onClose)}>
      <Typography>{t('Kart kasada geçmez. Bakiyesi silinmez; kartı yeniden açabilirsiniz.')}</Typography>
      <TextField autoFocus label={t('Neden')} placeholder={t('ör. Müşteri kaybettiğini söyledi')} value={reason} onChange={(e) => setReason(e.target.value)} slotProps={{ htmlInput: { maxLength: 200 } }} />
    </FormDialog>
  );
}

function ReplaceDialog({ card, onSaved, onClose }: { card: GiftCard; onSaved(c: GiftCard): void; onClose(): void }) {
  const [number, setNumber] = useState('');
  const { save, send } = useCardSave(card, onSaved);
  const key = number.replace(/[\s-]/g, '');
  return (
    <FormDialog title={t('Yeni kart numarası ver')} submitLabel={t('Numarayı değiştir')} busy={save.isPending} disabled={!/^[A-Za-z0-9]{4,32}$/.test(key)} error={save.error} onClose={onClose} onSubmit={() => send({ number: number.trim() }, onClose)}>
      <Typography>{t('Bakiye ve hareketler yeni numaraya geçer. Eski kart bir daha geçmez.')}</Typography>
      <TextField autoFocus required label={t('Yeni kartın numarası')} value={number} onChange={(e) => setNumber(e.target.value)} helperText={t('Yeni kartı okutun ya da numarasını yazın.')} slotProps={{ htmlInput: { maxLength: 60, autoComplete: 'off' } }} />
    </FormDialog>
  );
}

export function CardDialog({ card: c, businessId, canManage, onChanged, onClose }: { card: GiftCard; businessId: string; canManage: boolean; onChanged(c: GiftCard): void; onClose(): void }) {
  const [tab, setTab] = useState<'info' | 'history'>(canManage ? 'info' : 'history');
  const [sub, setSub] = useState<Sub | null>(null);
  const { save, send } = useCardSave(c, onChanged);
  const closeSub = () => setSub(null);
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="sm" fullScreen={useNarrowScreen()} aria-labelledby="gift-card-title">
      <DialogTitle id="gift-card-title" sx={{ overflowWrap: 'anywhere' }}>{cardNo(c.number)}</DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          <Stack direction="row" spacing={1.5} alignItems="center" useFlexGap flexWrap="wrap">
            <Typography variant="h5" component="p" sx={{ fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(c.balance)}</Typography>
            <StatusBadge status={GIFT_STATE[c.state].status} label={t(GIFT_STATE[c.state].label)} />
            <Typography variant="body2" color="text.secondary">{c.groupName} · {c.expiresOn ? t('Son gün {tarih}', { tarih: fmtDate(c.expiresOn) }) : t('Süresiz')}</Typography>
          </Stack>
          {c.state === 'BLOCKED' && <Alert severity="warning">{c.blockedReason ? t('Kart kapalı: {neden}', { neden: c.blockedReason }) : t('Kart kapalı.')}</Alert>}
          {canManage && c.state !== 'ARCHIVED' && (
            <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap">
              {c.state === 'ACTIVE' && <Button variant="outlined" onClick={() => setSub('grant')}>{t('Bakiye ver')}</Button>}
              <Button variant="outlined" onClick={() => setSub('replace')}>{t('Kayıp kart: yeni numara')}</Button>
              {c.state === 'BLOCKED' ? <Button variant="outlined" disabled={save.isPending} onClick={() => send({ blocked: false })}>{t('Kartı yeniden aç')}</Button>
                : <Button variant="outlined" color="error" onClick={() => setSub('block')}>{t('Kartı kapat')}</Button>}
            </Stack>
          )}
          <ErrorAlert error={save.error} />
          {canManage && (
            <Tabs value={tab} onChange={(_, v: typeof tab) => setTab(v)}>
              <Tab value="info" label={t('Kart bilgileri')} />
              <Tab value="history" label={t('Hareketler')} />
            </Tabs>
          )}
          {tab === 'info' ? <InfoForm key={c.id} card={c} onSaved={onChanged} /> : <History businessId={businessId} cardId={c.id} />}
        </Stack>
      </DialogContent>
      <DialogActions><Button onClick={onClose}>{t('Kapat')}</Button></DialogActions>
      {sub === 'grant' && <GrantDialog group={{ id: c.groupId, name: c.groupName }} card={{ id: c.id, label: cardNo(c.number) }} onClose={closeSub} onSaved={(b) => { if (!b.duplicate) onChanged({ ...c, balance: c.balance + b.amount }); }} />}
      {sub === 'block' && <BlockDialog card={c} onSaved={onChanged} onClose={closeSub} />}
      {sub === 'replace' && <ReplaceDialog card={c} onSaved={onChanged} onClose={closeSub} />}
    </Dialog>
  );
}
