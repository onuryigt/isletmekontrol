import { guestTotal, type GuestMode, type TableInfo } from './guestMix';
import { useLanguage } from './terminalLanguage';
/**
 * POS-3 satış ekranı pencereleri: masa açılışı (kişi sayısı, müşteri adı),
 * masadaki adisyonlardan seçim (çoklu adisyon), garson atama.
 */
import AddIcon from '@mui/icons-material/Add';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import { Alert, Box, Button, ButtonBase, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useEffect, useId, useState } from 'react';

import { useDs } from '../../design/ds';
import { fmtMoney } from '../../lib/format';
import { searchKey } from '../../lib/searchKey';
import { durationText, type FloorTicket, warningText, lockActive, minutesSince } from '../../lib/posFloor';
import { GuestNameField } from './GuestNameField';
import { Initials, QtyStepper, useFocusRing } from './ui';
import { ticketLabel } from './offline/labels';

/** Masa açılışı ya da düzenleme: kişi sayısı ve müşteri adı. */
export function GuestDialog({
  open,
  title,
  mode = 'OFF',
  askGuests,
  guestsRequired,
  askName,
  nameRequired = false,
  initial,
  busy,
  error,
  submitLabel,
  onClose,
  onSubmit,
  hideSoftKeyboard,
  named,
  onOpenTicket,
}: {
  open: boolean;
  title: string;
  mode?: GuestMode;
  askGuests: boolean;
  guestsRequired: boolean;
  askName: boolean;
  nameRequired?: boolean;
  initial?: TableInfo;
  busy?: boolean;
  error?: string | null;
  submitLabel?: string;
  onClose(): void;
  onSubmit(v: TableInfo): void;
  /** Adı yazılırken aranan açık adisyonlar: aynı kişiye ikinci adisyon açılmasın. */
  named?: { id: string; title: string; name: string; total: string }[];
  onOpenTicket?(id: string): void;
  /** Terminal ayarı: dokunmatikte sistem klavyesi açılmasın (barkodlu kasa). */
  hideSoftKeyboard?: boolean;
}) {
  const ds = useDs();
  const ring = useFocusRing();
  const titleId = useId();
  const { t } = useLanguage();
  const split = askGuests && mode !== 'OFF';
  const [edited, setEdited] = useState(false);
  const [mix, setMix] = useState(initial?.guests ?? null);
  const [count, setCount] = useState<number | null>(initial?.guestCount ?? null);
  const [name, setName] = useState(initial?.customerName ?? '');
  useEffect(() => {
    if (open) {
      setEdited(false);
      setMix(initial?.guests ?? null);
      setCount(initial?.guestCount ?? null);
      setName(initial?.customerName ?? '');
    }
  }, [open, initial?.guestCount, initial?.customerName, initial?.guests?.women, initial?.guests?.men, initial?.guests?.children]);
  // Ana kasa bağlantısı değişince aynı taslağı toplam olarak göster.
  const guests = mix ? guestTotal(mix) || null : count;
  const setGuests = (next: number | null) => {
    if (next === guests) return;
    // Kesintide toplam değiştiyse önceki dağılım artık güvenilir değil.
    setMix(null);
    setEdited(false);
    setCount(next);
  };
  const typed = searchKey(name);
  const whole = (other: string) => (' ' + searchKey(other) + ' ').includes(' ' + typed + ' ');
  const same = askName && onOpenTicket && typed.length > 1 && typed !== searchKey(initial?.customerName ?? '')
    ? (named ?? []).filter(x => (' ' + searchKey(x.name)).includes(' ' + typed))
      // Tam aynı ad önce: "Ali" yazınca Alina ve Aliye onu listeden düşürmesin.
      .sort((a, b) => Number(whole(b.name)) - Number(whole(a.name))).slice(0, 3) : [];
  const missingGuests = askGuests && guestsRequired && !guests;
  const missing = missingGuests || (askName && nameRequired && !name.trim());
  // D3-4 (Kardo K kod/A:29): kişi sayısı zorunluyken pencere dışına dokunmak ya da Esc kapatmaz;
  // yalnız açıkça "Vazgeç" (henüz adisyon açılmadı). Zorunlu değilken her yolla kapanır.
  const sticky = askGuests && guestsRequired && !initial?.guestCount;
  const submit = () => {
    if (missing || busy) return;
    onSubmit({ ...(split && guests && mix && edited ? { guests: mix } : {}), guestCount: askGuests ? guests : null, customerName: askName ? name.trim() || null : null });
  };
  return (
    <Dialog
      open={open}
      onClose={busy || sticky ? undefined : onClose}
      disableEscapeKeyDown={sticky}
      aria-labelledby={titleId}
      fullWidth
      maxWidth="xs"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault();
          submit();
        }
        // Rakam tuşu kişi sayısını seçer (isim alanı dışında).
        if (askGuests && !split && /^[1-9]$/.test(e.key) && !(e.target instanceof HTMLInputElement)) setGuests(Number(e.key));
      }}
    >
      <DialogTitle id={titleId} fontWeight={700}>
        {title}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2.5} sx={{ pt: 0.5 }}>
          {split && (
            <Stack spacing={1}>
              <Typography role="status" fontWeight={700}>{t('Kişi sayısı', 'Guests')} · {guests ?? 0}</Typography>
              {count && !mix ? <Typography variant="body2">{t('Yalnız toplam kayıtlı. Dağılım girmek için herkesi yeniden sayın.', 'Only the total is saved. Count all guests to enter a breakdown.')}</Typography> : null}
              {(['women', 'men', 'children'] as const).map(key => {
                if (key === 'children' && mode !== 'CHILD' && !initial?.guests?.children && !mix?.children) return null;
                const label = key === 'women' ? t('Kadın', 'Women') : key === 'men' ? t('Erkek', 'Men') : t('Çocuk', 'Children');
                const value = mix?.[key] ?? 0;
                return <Stack direction="row" alignItems="center" justifyContent="space-between" key={key}>
                  <Typography>{label}</Typography>
                  <QtyStepper label={label} value={value} min={busy ? value : 0} max={busy ? value : 333}
                    onChange={n => { setEdited(true); setMix(prev => ({ ...(prev ?? { women: 0, men: 0, children: 0 }), [key]: n })); }} />
                </Stack>;
              })}
            </Stack>
          )}
          {askGuests && !split && (
            <Box>
              <Typography fontWeight={600} sx={{ mb: 1 }} id={`${titleId}-g`}>
                {t('Kişi sayısı', 'Guests')}{guestsRequired ? '' : ` (${t('isteğe bağlı', 'optional')})`}
              </Typography>
              <Box role="radiogroup" aria-labelledby={`${titleId}-g`} sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 1, mb: 1.5 }}>
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <ButtonBase
                    key={n}
                    role="radio"
                    aria-checked={guests === n}
                    onClick={() => setGuests(guests === n && !guestsRequired ? null : n)}
                    sx={{ minHeight: 52, borderRadius: '10px', fontWeight: 700, fontSize: 18, border: `2px solid ${guests === n ? ds.accent : ds.line2}`, bgcolor: guests === n ? ds.accentSoft : ds.surface, ...ring }}
                  >
                    {n}
                  </ButtonBase>
                ))}
              </Box>
              <Stack direction="row" spacing={1.5} alignItems="center">
                <Typography variant="body2" color="text.secondary">
                  {t('Daha kalabalık', 'Larger party')}:
                </Typography>
                <QtyStepper label={t('Kişi sayısı', 'Guests')} value={guests ?? 0} min={0} max={999} onChange={(n) => setGuests(n || null)} size={44} />
              </Stack>
            </Box>
          )}
          {askName && (
            <GuestNameField required={nameRequired} value={name} onChange={setName} hideSoftKeyboard={hideSoftKeyboard} autoFocus={!askGuests} busy={busy} onEnter={submit} />
          )}
          {same.length > 0 && <Stack spacing={1} role="group" aria-label={t('Bu adla açık adisyon var', 'Open ticket under this name')}>
            <Typography fontWeight={600}>{t('Bu adla açık adisyon var', 'Open ticket under this name')}</Typography>
            {same.map(x => <Button key={x.id} variant="outlined" disabled={busy} onClick={() => onOpenTicket?.(x.id)}
              sx={{ minHeight: 48, justifyContent: 'space-between', textAlign: 'start', gap: 1 }}>
              <span>{x.title} · {x.name}</span><span>{x.total}</span>
            </Button>)}
          </Stack>}
          {error && (
            <Alert severity="error" role="alert">
              {error}
            </Alert>
          )}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>
          {t('Vazgeç', 'Cancel')}
        </Button>
        <Button variant="contained" size="large" onClick={submit} disabled={missing || busy}>
          {missingGuests ? t('Kişi sayısını seçin', 'Select guest count') : submitLabel ?? t('Masayı aç', 'Open table')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Masada birden çok adisyon: hangisi, ya da yeni adisyon. */
export function TicketChooser({
  open,
  tableName,
  tickets,
  now,
  membershipId,
  canAdd,
  onClose,
  onPick,
  onNew,
}: {
  open: boolean;
  tableName: string;
  tickets: FloorTicket[];
  now: number;
  membershipId: string;
  canAdd: boolean;
  onClose(): void;
  onPick(t: FloorTicket): void;
  onNew(): void;
}) {
  const ds = useDs();
  const { t: tr } = useLanguage();
  const ring = useFocusRing();
  const titleId = useId();
  return (
    <Dialog open={open} onClose={onClose} aria-labelledby={titleId} fullWidth maxWidth="xs">
      <DialogTitle id={titleId} fontWeight={700}>
        {tableName}: {tr('adisyon seçin', 'select a ticket')}
      </DialogTitle>
      <DialogContent sx={{ px: 1.5 }}>
        <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1 }}>
          {tickets.map((t, i) => {
            const conflict = t.paymentConflict && !t.hidden ? warningText('PAYMENT_CONFLICT') : '';
            const amount = t.amountUnknown ? tr('Tutar bilinmiyor', 'Amount unavailable') : fmtMoney(t.total);
            const other = lockActive(t.lock, now) && t.lock!.membershipId !== membershipId;
            return (
              <li key={t.id}>
                <ButtonBase
                  onClick={() => onPick(t)}
                  autoFocus={i === 0}
                  sx={{ width: '100%', display: 'grid', gridTemplateColumns: '1fr auto', textAlign: 'left', gap: 0.25, p: 1.5, borderRadius: '10px', border: `1px solid ${ds.line2}`, ...ring }}
                  aria-label={`${tr('Adisyon', 'Ticket')} ${ticketLabel(t)}${t.customerName ? `, ${t.customerName}` : ''}, ${amount}${conflict ? ', ' + conflict : ''}${other ? `, ${tr('{name} düzenliyor', 'being edited by {name}', { name: t.lock!.name ?? '' })}` : ''}`}
                >
                  <Typography fontWeight={700}>
                    {ticketLabel(t)}{conflict && ' · ' + conflict}
                    {t.customerName ? ` · ${t.customerName}` : ''}
                  </Typography>
                  <Typography fontWeight={700} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {amount}
                  </Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t.guestCount ? `${t.guestCount} ${tr('kişi', 'guests')} · ` : ''}
                    {durationText(minutesSince(t.openedAt, now))}
                    {t.waiterName ? ` · ${t.waiterName}` : ''}
                  </Typography>
                  {other && (
                    <Typography variant="caption" sx={{ color: ds.crit, display: 'inline-flex', alignItems: 'center', gap: 0.25 }}>
                      <LockOutlinedIcon sx={{ fontSize: 13 }} />
                      {t.lock!.name}
                    </Typography>
                  )}
                </ButtonBase>
              </li>
            );
          })}
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose}>{tr('Vazgeç', 'Cancel')}</Button>
        {canAdd && (
          <Button variant="contained" startIcon={<AddIcon />} onClick={onNew}>
            {tr('Yeni adisyon', 'New ticket')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}

/** Garson (masadan sorumlu personel) seçimi. */
export function WaiterDialog({
  open,
  staff,
  current,
  busy,
  error,
  onClose,
  onPick,
}: {
  open: boolean;
  staff: { membershipId: string; name: string; initials: string }[];
  current: string | null;
  busy?: boolean;
  error?: string | null;
  onClose(): void;
  onPick(membershipId: string): void;
}) {
  const ds = useDs();
  const { t } = useLanguage();
  const ring = useFocusRing();
  const titleId = useId();
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose} aria-labelledby={titleId} fullWidth maxWidth="xs">
      <DialogTitle id={titleId} fontWeight={700}>
        {t('Garson', 'Waiter')}
      </DialogTitle>
      <DialogContent sx={{ px: 1.5 }}>
        <Box role="radiogroup" aria-labelledby={titleId} sx={{ display: 'grid', gap: 1 }}>
          {staff.map((s) => (
            <ButtonBase
              key={s.membershipId}
              role="radio"
              aria-checked={s.membershipId === current}
              disabled={busy}
              onClick={() => onPick(s.membershipId)}
              sx={{ justifyContent: 'flex-start', gap: 1.5, p: 1.25, borderRadius: '10px', border: `2px solid ${s.membershipId === current ? ds.accent : ds.line2}`, bgcolor: s.membershipId === current ? ds.accentSoft : ds.surface, ...ring }}
            >
              <Initials text={s.initials} size={36} />
              <Typography fontWeight={600}>{s.name}</Typography>
            </ButtonBase>
          ))}
        </Box>
        {error && (
          <Alert severity="error" role="alert" sx={{ mt: 2 }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} disabled={busy}>
          {t('Kapat', 'Close')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
