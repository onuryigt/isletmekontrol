/**
 * POS-3: adisyon panelinin masa parçaları: salt okunur (kilit) şeridi, masa
 * bilgisi (kişi, garson, müşteri, durum) ve masadaki alt düğmeler.
 */
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutline';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import ReceiptOutlinedIcon from '@mui/icons-material/ReceiptOutlined';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import { Alert, Box, Button, Chip, Stack } from '@mui/material';

import { useLanguage } from './terminalLanguage';
import { fillWords } from './terminalWords';
import { useDs } from '../../design/ds';
import type { Ticket } from '../../lib/pos';
import { AFTER_ORDER_LABEL, type PosSettingsValues, TABLE_STATE_LABEL, ticketState } from '../../lib/posFloor';
import type { ReadOnlyReason } from './useLease';

export function LockBanner({ reason, canTakeover, busy, onTakeover, onRetry }: { reason: ReadOnlyReason; canTakeover: boolean; busy: boolean; onTakeover(): void; onRetry(): void }) {
  const { t } = useLanguage();
  const who = `${reason.name ?? t('Başka bir personel', 'Another staff member')}${reason.terminalName ? ` (${reason.terminalName})` : ''}`;
  const text =
    reason.kind === 'taken'
      ? reason.sameStaff
        ? reason.terminalName
          ? fillWords(t('Bu adisyonu {terminal} terminalinde açtınız; burada salt okunur.', 'You opened this ticket on terminal {terminal}. It is read-only here.'), { terminal: reason.terminalName })
          : t('Bu adisyonu başka bir terminalde açtınız; burada salt okunur.', 'You opened this ticket on another terminal. It is read-only here.')
        : fillWords(t('{kim} bu adisyonu devraldı. Ekran salt okunur.', '{kim} took over this ticket. This screen is read-only.'), { kim: who })
      : fillWords(t('{kim} bu adisyonu düzenliyor. Salt okunur açıldı.', '{kim} is editing this ticket. It was opened read-only.'), { kim: who });
  return (
    <Alert
      severity="warning"
      icon={<LockOutlinedIcon />}
      role="status"
      // Dar ekranda düğmeler metnin altına iner.
      sx={{ mx: 1.5, mb: 1, alignItems: 'center', flexWrap: 'wrap', '& .MuiAlert-message': { flex: '1 1 160px', minWidth: 0, overflowWrap: 'anywhere' } }}
      action={
        <Stack direction="row" spacing={0.5}>
          <Button color="inherit" size="small" onClick={onRetry} disabled={busy} sx={{ minHeight: 48 }}>
            {t('Yenile', 'Refresh')}
          </Button>
          {canTakeover && (
            <Button color="inherit" size="small" variant="outlined" onClick={onTakeover} disabled={busy} sx={{ minHeight: 48 }}>
              {t('Devral', 'Take over')}
            </Button>
          )}
        </Stack>
      }
    >
      {text}
    </Alert>
  );
}

export function TableContext({
  ticket,
  readOnly,
  showWaiter,
  sinceText,
  onGuests,
  onWaiter,
}: {
  ticket: Ticket;
  readOnly: boolean;
  showWaiter: boolean;
  sinceText: string;
  onGuests(): void;
  onWaiter(): void;
}) {
  const { t, tableState: stateLabel } = useLanguage();
  const ds = useDs();
  const state = ticketState({ itemCount: ticket.lines.length, billRequestedAt: ticket.billRequestedAt ?? null, payingAt: ticket.payingAt ?? null });
  const tone = state === 'BILL' ? ds.warn : state === 'PAYING' ? ds.good : ds.ink2;
  return (
    <Stack direction="row" useFlexGap flexWrap="wrap" gap={0.5}
      sx={{ py: 0.75, '& .MuiChip-root': { height: 32, borderRadius: '10px', fontSize: 13, borderColor: ds.line2 }, '& .MuiChip-clickable': { height: 44 } }}
      aria-label="Masa bilgisi">
      {ticket.areaName && <Chip size="small" label={ticket.areaName} variant="outlined" />}
      <Chip
        size="small"
        icon={<PeopleOutlineIcon />}
        label={ticket.guestCount ? `${ticket.guestCount} ${t('kişi', 'guests')}` : t('Kişi sayısı', 'Guests')}
        onClick={readOnly ? undefined : onGuests}
        aria-label={ticket.guestCount ? `Kişi sayısı ${ticket.guestCount}, değiştir` : 'Kişi sayısı gir'}
        variant="outlined"
      />
      {ticket.customerName ? (
        <Chip size="small" variant="outlined" icon={<PersonOutlineIcon />} label={ticket.customerName} onClick={readOnly ? undefined : onGuests} aria-label={`Adisyon adı ${ticket.customerName}, değiştir`} />
      ) : (
        // D3-7: ad, açılışta sorulmasa da sonradan verilebilir (Kardo "Adisyona İsim Ver").
        !readOnly && <Chip size="small" icon={<PersonOutlineIcon />} label="Ad ver" onClick={onGuests} aria-label="Adisyona ad ver" variant="outlined" />
      )}
      {showWaiter && (
        <Chip size="small" label={`${t('Garson', 'Waiter')}: ${ticket.waiterName ?? '—'}`} onClick={readOnly ? undefined : onWaiter} aria-label={`Garson ${ticket.waiterName ?? 'yok'}, değiştir`} variant="outlined" />
      )}
      <Box component="span" sx={{ color: tone, fontWeight: 700, fontSize: 13, alignSelf: 'center', px: 0.75 }}>
        {stateLabel(state, TABLE_STATE_LABEL[state])}{sinceText ? ` · ${sinceText}` : ''}
      </Box>
    </Stack>
  );
}

export function TableFooter({
  busy,
  readOnly,
  billRequested,
  hasLines,
  canClear,
  afterOrder,
  onBill,
  onSave,
  basket,
  hintId,
  onClear,
  layout = 'primary',
  emphasize = false,
}: {
  busy: boolean;
  readOnly: boolean;
  billRequested: boolean;
  hasLines: boolean;
  canClear: boolean;
  afterOrder: PosSettingsValues['afterOrder'];
  onBill(): void;
  onSave(): void;
  basket?: boolean;
  /** Düğmenin neden kapalı olduğunu yazan öğe. */
  hintId?: string;
  onClear(): void;
  layout?: 'primary' | 'tools';
  emphasize?: boolean;
}) {
  const { t } = useLanguage();
  const ds = useDs();
  if (layout === 'tools') return (
    <Stack direction="row" gap={0.5} flexWrap="wrap">
      <Button variant="outlined" color="error" onClick={onClear} disabled={!canClear || busy || readOnly} sx={{ borderColor: ds.line2, borderRadius: '10px', minHeight: 44 }}>
        {t('Temizle', 'Clear')}
      </Button>
      <Button
        variant={billRequested ? 'contained' : 'outlined'}
        color={billRequested ? 'warning' : 'inherit'}
        startIcon={<ReceiptOutlinedIcon sx={{ fontSize: '18px !important' }} />}
        onClick={onBill}
        disabled={!hasLines || busy || readOnly}
        aria-pressed={billRequested}
        sx={{ borderColor: ds.line2, borderRadius: '10px', minHeight: 44, whiteSpace: 'nowrap', minWidth: 0, px: 1, '& .MuiButton-startIcon': { mr: 0.5 } }}
      >
        {billRequested ? t('Hesap istendi', 'Bill requested') : t('Hesap iste', 'Request bill')}
      </Button>
    </Stack>
  );
  return (
    <Button variant={emphasize ? 'contained' : 'outlined'} color="inherit" startIcon={basket && !readOnly ? <SendOutlinedIcon /> : <SaveOutlinedIcon />} onClick={onSave} disabled={busy} aria-describedby={hintId}
      title={`Kaydet: ${AFTER_ORDER_LABEL[afterOrder]}`}
      aria-label={basket && !readOnly ? t('Adisyona ekle', 'Add to ticket') : `Kaydet ve ${AFTER_ORDER_LABEL[afterOrder].toLocaleLowerCase('tr')}`}
      sx={{
        minHeight: 56, fontSize: 16, borderRadius: '12px', borderColor: ds.line2, fontWeight: 700, px: 0.75,
        ...(emphasize ? { bgcolor: ds.button, color: ds.buttonText, '&:hover': { bgcolor: ds.button, filter: 'brightness(0.94)' } } : {}),
      }}>
      {basket && !readOnly ? t('Siparişi gönder', 'Send order') : t('Kaydet', 'Save')}
    </Button>
  );
}
