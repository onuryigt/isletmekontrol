import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useEffect, useId, useRef, useState } from 'react';

import { FONT_DISPLAY } from '../../../design/tokens';
import { fmtMoney } from '../../../lib/format';
import { posPhrase } from '../../../lib/posPhrases';
import type { Ticket } from '../../../lib/pos';
import type { CashRoom } from './cashRoom';
import { PaymentDialog } from '../PaymentDialog';
import { RegisterTextField } from '../RegisterTextField';
import { useLanguage } from '../terminalLanguage';
import { displayNumberSx } from '../ui';
import { amountsOf, type Method, parseSplitCount, splitShare } from './paymentModel';

interface Props {
  cashRoom?: CashRoom;
  ticket: Ticket | null;
  methods: Method[];
  shared: boolean;
  available: boolean;
  busy: boolean;
  onPay(method: Method, amount: number, tendered: number, remaining: number, note?: string): Promise<Ticket | null>;
  onClose(summary?: string): void;
}

// Yalnız pay sırası geçicidir. Onaylanan her nakit tutarı normal kalıcı ödeme kuyruğuna gider.
export function OfflineSplit({ cashRoom, ticket, methods, available, busy, shared, onPay, onClose }: Props) {
  const { t } = useLanguage();
  const title = useId();
  const [start] = useState(() => ({ id: ticket?.id, ...amountsOf(ticket) }));
  const [count, setCount] = useState('');
  const [parts, setParts] = useState(0);
  const [paid, setPaid] = useState(0);
  const [left, setLeft] = useState(start.remaining);
  const [last, setLast] = useState<{ amount: number; change: number; warning?: string } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);
  const current = amountsOf(ticket);
  const method = methods.find(m => m.id === selected);
  const changed = failed || !available || ticket?.id !== start.id || current.total !== start.total ||
    current.remaining !== left || (selected !== null && !method);
  useEffect(() => {
    // Eski payı bağlantı ya da adisyon değiştikten sonra kendiliğinden açma.
    if (changed && !lock.current) setFailed(true);
  }, [changed]);
  const share = parts ? splitShare(left, parts - paid) : 0;
  const person = t('Kişi', 'Person') + ' ' + (paid + 1) + '/' + parts;
  const money = (value: number) => <bdi dir="ltr">{fmtMoney(value)}</bdi>;

  const progress = `${t('Alındı', 'Received')} ${paid}/${parts}`;
  function finish() {
    if (busy || lock.current) return;
    const remaining = !changed && ticket?.id === start.id ? ` · ${t('Kalan', 'Remaining')} ${fmtMoney(left)}` : '';
    onClose(paid && parts ? progress + remaining : undefined);
  }

  function begin() {
    const n = parseSplitCount(count);
    if ('error' in n) return setError(t('2 ile 999 arasında bir kişi sayısı girin.', 'Enter 2 to 999 people.'));
    if (n.parts > left) return setError(t('Her pay en az bir kuruş olmalı.', 'Each share must be at least one cent.'));
    setParts(n.parts);
    setError('');
  }

  if (method && (!changed || lock.current)) {
    return <PaymentDialog cashRoom={cashRoom} step={{ method, amount: share, remaining: left, mode: 'SPLIT', tip: 0, offline: true, label: person }}
      onClose={() => setSelected(null)}
      onConfirm={async result => {
        if (lock.current || busy || changed || result.amount !== share || result.force) return;
        lock.current = true;
        try {
          const tendered = result.tendered ?? share;
          const next = result.note ? await onPay(method, share, tendered, left, result.note)
            : await onPay(method, share, tendered, left);
          setSelected(null);
          if (!next || next.id !== start.id || amountsOf(next).remaining !== left - share) {
            setFailed(true);
            return;
          }
          if (left === share) return onClose();
          setPaid(paid + 1);
          setLast({ amount: share, change: tendered - share, warning: next.localPrintWarning });
          setLeft(left - share);
        } finally {
          lock.current = false;
        }
      }} />;
  }

  return (
    <Dialog open onClose={busy ? undefined : finish} aria-labelledby={title} fullWidth maxWidth="xs">
      <DialogTitle id={title} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>
        {parts ? t('Eşit böl', 'Split equally') : t('Kaç kişiye bölünsün?', 'How many people?')}
      </DialogTitle>
      <DialogContent>
        <Stack spacing={2}>
          {last?.warning && <Alert severity="warning">{posPhrase(last.warning, t)}</Alert>}
          {changed && paid > 0 && <Typography role="status">{progress}</Typography>}
          {changed ? (
            <Alert severity="warning">{t('Ödeme koşulları değişti. Yeniden para almadan önce adisyonu ve ödemeleri kontrol edin.', 'Payment conditions changed. Check the ticket and payments before taking more cash.')}</Alert>
          ) : <>
            <Stack direction="row" justifyContent="space-between" alignItems="baseline">
              <Typography color="text.secondary">{t('Kalan', 'Remaining')}</Typography>
              <Typography sx={{ ...displayNumberSx, fontSize: 24 }}>{money(left)}</Typography>
            </Stack>
            {!shared && <Alert severity="warning">{t('Bu değişiklik öbür kasalarda görünmez. Hesabı bu kasadan alın.', 'Other registers cannot see this change. Take all payments here.')}</Alert>}
            {!parts ? <>
              <Stack direction="row" gap={1}>
                {[2, 3, 4].map(n => <Button key={n} variant={count === String(n) ? 'contained' : 'outlined'}
                  aria-pressed={count === String(n)} disabled={n > left} sx={{ flex: 1, minHeight: 48 }}
                  onClick={() => { setCount(String(n)); setError(''); }}>{n} {t('kişi', 'people')}</Button>)}
              </Stack>
              <Box component="form" id={title + '-form'} onSubmit={e => { e.preventDefault(); begin(); }} noValidate>
                <RegisterTextField label={t('Kişi sayısı', 'Number of people')} mode="numeric" fullWidth value={count}
                  onValue={v => { setCount(v.replace(/\D/g, '').slice(0, 4)); setError(''); }}
                  helperText={error || t('Her pay ayrı nakit ödemedir.', 'Each share is a separate cash payment.')} error={!!error} />
              </Box>
            </> : <>
              {last && <Alert severity="success" role="status">
                {t('Alındı', 'Received')} {money(last.amount)} · {t('Para üstü', 'Change')} {money(last.change)} · {paid}/{parts}
              </Alert>}
              <Box aria-live="polite">
                <Typography color="text.secondary">{person}</Typography>
                <Typography sx={{ ...displayNumberSx, fontSize: 36 }}>{money(share)}</Typography>
              </Box>
              {methods.map(m => <Button key={m.id} variant="contained" sx={{ minHeight: 52, fontSize: 16 }}
                disabled={busy || share <= 0} onClick={() => setSelected(m.id)}>{m.name} · {money(share)}</Button>)}
            </>}
          </>}
        </Stack>
      </DialogContent>
      <DialogActions sx={{ p: 2 }}>
        <Button sx={{ minHeight: 48 }} onClick={finish} disabled={busy}>
          {parts ? t('Bölmeyi bitir', 'End split') : t('Vazgeç', 'Cancel')}
        </Button>
        {!changed && !parts && <Button type="submit" form={title + '-form'} variant="contained"
          disabled={busy} sx={{ minHeight: 48, flex: 1 }}>{t('Böl', 'Split')}</Button>}
      </DialogActions>
    </Dialog>
  );
}
