import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Divider, Stack, Typography } from '@mui/material';
import { useEffect, useRef, useState } from 'react';
import type { Ticket } from '../../lib/pos';
import { errorText } from '../../components/common';
import { posPhrase } from '../../lib/posPhrases';
import type { PosApi } from './posApi';
import { useLanguage } from './terminalLanguage';

export type PackageList = {
  member: { id: string; blocked: boolean } | null;
  packages: {
    id: string; name: string; total: number; used: number; left: number; dailyLimit: number | null;
    leftToday: number; expiresOn: string | null; daysLeft: number | null; lineIds: string[];
  }[];
};

export type PackageAction =
  | { type: 'USE_PACKAGE'; lineId: string; packageGrantId: string; quantity: number }
  | { type: 'REMOVE_DISCOUNT'; lineId: string };

export function ProductPackages({ ticket, api, available, onSave, onClose }: {
  ticket: Ticket;
  api: Pick<PosApi, 'productPackages'>;
  available: boolean;
  onSave: (action: PackageAction) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useLanguage();
  const [list, setList] = useState<PackageList>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const [selection, select] = useState<{ grant: string; line: string; quantity: number }>();
  useEffect(() => {
    let active = true;
    setList(undefined);
    select(undefined);
    setError('');
    if (available) void api.productPackages(ticket.id).then(data => {
      if (active) setList(data);
    }).catch(err => { if (active) setError(posPhrase(errorText(err), t)); });
    return () => { active = false; };
  }, [api, ticket.id, ticket.version, attempt, available]);

  const save = async (action: PackageAction) => {
    if (!available || sending.current || !list || error) return;
    sending.current = true;
    setBusy(true);
    try {
      await onSave(action);
      onClose();
    } catch (err) {
      setList(undefined);
      select(undefined);
      setError(posPhrase(errorText(err), t));
    } finally {
      setBusy(false);
      sending.current = false;
    }
  };
  const used = ticket.lines.filter(l => l.packageGrantId);
  return <Dialog open fullWidth maxWidth="sm" aria-labelledby="package-title" onClose={busy ? undefined : onClose}>
    <DialogTitle id="package-title">{t('Ürün paketleri', 'Product packages')} · {ticket.customerLabel}</DialogTitle>
    <DialogContent dividers>
      {!available ? <Alert severity="warning">{t('Adisyonu ve bağlantıyı kontrol edin.', 'Check the ticket and connection.')}</Alert>
        : error ? <Alert severity="error" action={<Button onClick={() => setAttempt(a => a + 1)}>{t('Yenile', 'Refresh')}</Button>}>{error}</Alert>
        : !list ? <Typography role="status">{t('Haklar kontrol ediliyor…', 'Checking credits…')}</Typography>
        : <Stack spacing={2} divider={<Divider />}>
          {used.map(line => <Stack key={line.id} direction="row" alignItems="center" justifyContent="space-between">
            <Typography>{line.quantity} × {line.name} · {line.discount?.name}</Typography>
            <Button disabled={busy} sx={{ minHeight: 48 }} onClick={() => void save({ type: 'REMOVE_DISCOUNT', lineId: line.id })}>
              {t('Kullanımı geri al', 'Undo redemption')}
            </Button>
          </Stack>)}
          {!list.member ? <Alert severity="info">{t('Üye kaydı bulunamadı.', 'No membership found.')}</Alert>
            : list.member.blocked ? <Alert severity="warning">{t('Bu üye paket kullanamaz.', 'This member cannot use packages.')}</Alert>
            : !list.packages.length ? <Typography>{t('Kullanılabilir paket yok.', 'No available packages.')}</Typography>
            : list.packages.map(g => {
              const eligible = ticket.lines.filter(l => !l.packageGrantId && g.lineIds.includes(l.id));
              return <Stack key={g.id} spacing={1}>
                <Typography fontWeight={700}>{g.name} · {g.left}/{g.total} {t('kaldı', 'left')}</Typography>
                <Typography variant="body2">{t('Bugün kullanılabilir', 'Available today')} · {g.leftToday}
                  {g.expiresOn && ' · ' + t('Son gün', 'Valid until') + ' ' + g.expiresOn.slice(0, 10).split('-').reverse().join('.')}</Typography>
                {!eligible.length && <Typography>{t('Adisyonda uygun ürün yok.', 'No eligible item on this ticket.')}</Typography>}
                {eligible.map(l => {
                  const max = Math.min(g.left, g.leftToday, Math.floor(l.quantity - (l.paidQuantity ?? 0)));
                  const chosen = selection?.grant === g.id && selection.line === l.id;
                  const qty = chosen ? selection.quantity : 1;
                  const choose = (quantity: number) => select({ grant: g.id, line: l.id, quantity });
                  return <Stack key={l.id} spacing={1}>
                    <Button variant={chosen ? 'outlined' : 'text'} disabled={busy || !Number.isSafeInteger(max) || max < 1}
                      sx={{ minHeight: 48, justifyContent: 'flex-start' }} aria-pressed={chosen} onClick={() => choose(1)}>
                      {l.quantity} × {l.name}{l.note && ' · ' + l.note}
                    </Button>
                    {chosen && <Stack spacing={1}>
                      <Typography variant="body2">{t('Ek seçimlerin fiyat farkı adisyonda kalır.', 'Option surcharges stay on the bill.')}</Typography>
                      <Stack direction="row" useFlexGap flexWrap="wrap" gap={1} alignItems="center">
                        <Button aria-label={t('Azalt', 'Decrease')} disabled={busy || qty <= 1} onClick={() => choose(qty - 1)} sx={{ minHeight: 48 }}>−</Button>
                        <Typography>{qty}</Typography>
                        <Button aria-label={t('Artır', 'Increase')} disabled={busy || qty >= max} onClick={() => choose(qty + 1)} sx={{ minHeight: 48 }}>+</Button>
                        <Button variant="contained" sx={{ minHeight: 48 }} disabled={busy || qty > max}
                          onClick={() => void save({ type: 'USE_PACKAGE', packageGrantId: g.id, lineId: l.id, quantity: qty })}>
                          {qty} {t('hak kullan', 'redeem')}
                        </Button>
                      </Stack>
                    </Stack>}
                  </Stack>;
                })}
              </Stack>;
            })}
        </Stack>}
    </DialogContent>
    <DialogActions><Button disabled={busy} onClick={onClose} sx={{ minHeight: 48 }}>{t('Kapat', 'Close')}</Button></DialogActions>
  </Dialog>;
}
