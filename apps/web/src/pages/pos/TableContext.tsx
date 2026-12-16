/**
 * POS-3: adisyon panelinin masa parçaları: salt okunur (kilit) şeridi, masa
 * bilgisi (kişi, garson, müşteri, durum) ve masadaki alt düğmeler.
 */
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import PeopleOutlineIcon from '@mui/icons-material/PeopleOutline';
import PersonOutlineIcon from '@mui/icons-material/PersonOutline';
import ReceiptOutlinedIcon from '@mui/icons-material/ReceiptOutlined';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import { Alert, Box, Button, Chip, Stack } from '@mui/material';

import { useLanguage } from './terminalLanguage';
import { useDs } from '../../design/ds';
import type { Ticket } from '../../lib/pos';
import { AFTER_ORDER_LABEL, type PosSettingsValues, TABLE_STATE_LABEL, ticketState } from '../../lib/posFloor';
import type { ReadOnlyReason } from './useLease';

export function LockBanner({ reason, canTakeover, busy, onTakeover, onRetry }: { reason: ReadOnlyReason; canTakeover: boolean; busy: boolean; onTakeover(): void; onRetry(): void }) {
  const who = `${reason.name ?? 'Başka bir personel'}${reason.terminalName ? ` (${reason.terminalName})` : ''}`;
  const text =
    reason.kind === 'taken'
      ? reason.sameStaff
        ? `Bu adisyonu ${reason.terminalName ?? 'başka bir terminal'} terminalinde açtınız; burada salt okunur.`
        : `${who} bu adisyonu devraldı. Ekran salt okunur.`
      : `${who} bu adisyonu düzenliyor. Salt okunur açıldı.`;
  return (
    <Alert
      severity="warning"
      icon={<LockOutlinedIcon />}
      role="status"
      sx={{ mx: 1.5, mb: 1, alignItems: 'center' }}
      action={
        <Stack direction="row" spacing={0.5}>
          <Button color="inherit" size="small" onClick={onRetry} disabled={busy}>
            Yenile
          </Button>
          {canTakeover && (
            <Button color="inherit" size="small" variant="outlined" onClick={onTakeover} disabled={busy}>
              Devral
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
  // Dokunulan çipler 36 px görünür, 44 px dokunma alanı (görünmez kenar).
  const tap = { height: 36, position: 'relative', '&::after': { content: '""', position: 'absolute', inset: '-4px 0' } } as const;
  return (
    // Çipler dokunmatikte en az 36 px (C·P3-09: küçük hedef).
    <Stack direction="row" spacing={0.75} sx={{ px: 1.5, pb: 1, flexWrap: 'wrap', rowGap: 0.75, '& .MuiChip-root': { height: 36, borderRadius: '18px', fontSize: 14 } }} aria-label="Masa bilgisi">
      {ticket.areaName && <Chip size="small" label={ticket.areaName} variant="outlined" />}
      <Chip
        size="small"
        icon={<PeopleOutlineIcon />}
        label={ticket.guestCount ? `${ticket.guestCount} ${t('kişi', 'guests')}` : t('Kişi sayısı', 'Guests')}
        onClick={readOnly ? undefined : onGuests}
        aria-label={ticket.guestCount ? `Kişi sayısı ${ticket.guestCount}, değiştir` : 'Kişi sayısı gir'}
        variant={ticket.guestCount ? 'filled' : 'outlined'}
        sx={tap}
      />
      {ticket.customerName ? (
        <Chip size="small" sx={tap} icon={<PersonOutlineIcon />} label={ticket.customerName} onClick={readOnly ? undefined : onGuests} aria-label={`Adisyon adı ${ticket.customerName}, değiştir`} />
      ) : (
        // D3-7: ad, açılışta sorulmasa da sonradan verilebilir (Kardo "Adisyona İsim Ver").
        !readOnly && <Chip size="small" sx={tap} icon={<PersonOutlineIcon />} label="Ad ver" onClick={onGuests} aria-label="Adisyona ad ver" variant="outlined" />
      )}
      {showWaiter && (
        <Chip size="small" label={`${t('Garson', 'Waiter')}: ${ticket.waiterName ?? '—'}`} onClick={readOnly ? undefined : onWaiter} aria-label={`Garson ${ticket.waiterName ?? 'yok'}, değiştir`} variant="outlined" sx={tap} />
      )}
      <Chip size="small" label={`${stateLabel(state, TABLE_STATE_LABEL[state])}${sinceText ? ` · ${sinceText}` : ''}`} sx={{ color: tone, borderColor: tone, fontWeight: 700 }} variant="outlined" />
      <Box sx={{ flex: 1 }} />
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
  onClear(): void;
  layout?: 'primary' | 'tools';
  emphasize?: boolean;
}) {
  const { t } = useLanguage();
  const ds = useDs();
  if (layout === 'tools') return (
    <Stack direction="row" gap={0.5} flexWrap="wrap">
      <Button variant="outlined" color="error" onClick={onClear} disabled={!canClear || busy || readOnly} sx={{ borderColor: ds.line2, minHeight: 44 }}>
        {t('Temizle', 'Clear')}
      </Button>
      <Button
        variant={billRequested ? 'contained' : 'outlined'}
        color={billRequested ? 'warning' : 'inherit'}
        startIcon={<ReceiptOutlinedIcon sx={{ fontSize: '18px !important' }} />}
        onClick={onBill}
        disabled={!hasLines || busy || readOnly}
        aria-pressed={billRequested}
        sx={{ borderColor: ds.line2, minHeight: 44, whiteSpace: 'nowrap', minWidth: 0, px: 1, '& .MuiButton-startIcon': { mr: 0.5 } }}
      >
        {billRequested ? t('Hesap istendi', 'Bill requested') : t('Hesap iste', 'Request bill')}
      </Button>
    </Stack>
  );
  return (
    <Button variant={emphasize ? 'contained' : 'outlined'} color="inherit" startIcon={<SaveOutlinedIcon />} onClick={onSave} disabled={busy}
      title={`Kaydet: ${AFTER_ORDER_LABEL[afterOrder]}`}
      aria-label={basket && !readOnly ? t('Adisyona ekle', 'Add to ticket') : `Kaydet ve ${AFTER_ORDER_LABEL[afterOrder].toLocaleLowerCase('tr')}`}
      sx={{
        minHeight: 48, borderColor: ds.line2, fontWeight: 700, px: 0.75,
        ...(emphasize ? { bgcolor: ds.button, color: ds.buttonText, '&:hover': { bgcolor: ds.button, filter: 'brightness(0.94)' } } : {}),
      }}>
      {basket && !readOnly ? t('Siparişi gönder', 'Send order') : t('Kaydet', 'Save')}
    </Button>
  );
}
