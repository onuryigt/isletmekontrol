import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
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
import { forgotten, payableLines, recall, remember, selectedDue, take } from './itemSplit';
import { amountsOf, type Method, parseSplitCount, selectAllUnpaid, type Selection, setLineQty, splitShare, toggleLine } from './paymentModel';
import { SplitPanel } from './SplitPanel';

const NO_SELECTION: Selection = new Map();

interface Props {
  lineImage?(id: string): string | null | undefined;
  /** Eşitlenen satırın sunucudaki kimliği. */
  resolveLine?(id: string): string;
  cashRoom?: CashRoom;
  ticket: Ticket | null;
  methods: Method[];
  shared: boolean;
  available: boolean;
  busy: boolean;
  onPay(method: Method, amount: number, tendered: number, remaining: number, note?: string): Promise<Ticket | null>;
  onClose(summary?: string): void;
  /** Kesintide başka bir hesapla birlikte ödeme; yoksa seçenek çıkmaz. */
  onTogether?(): void;
}

// Yalnız pay sırası geçicidir. Onaylanan her nakit tutarı normal kalıcı ödeme kuyruğuna gider.
export function OfflineSplit({ cashRoom, ticket, methods, available, busy, shared, lineImage, resolveLine, onPay, onClose, onTogether }: Props) {
  const { t } = useLanguage();
  const title = useId();
  const [start] = useState(() => ({ id: ticket?.id, ...amountsOf(ticket) }));
  // Yarım kalan ürüne göre bölme kaldığı yerden sürer.
  const [taken, setTaken] = useState(() => recall(ticket, resolveLine));
  const [lost] = useState(() => forgotten(ticket, resolveLine));
  const [byItem, setByItem] = useState(taken.size > 0);
  const [selection, setSelection] = useState<Selection>(NO_SELECTION);
  const [received, setReceived] = useState(0);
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
    current.remaining !== left || (selected !== null && !method) ||
    (byItem && [...taken.keys()].some(id => !ticket?.lines.some(l => l.id === id)));
  useEffect(() => {
    // Eski payı bağlantı ya da adisyon değiştikten sonra kendiliğinden açma.
    if (changed && !lock.current) setFailed(true);
  }, [changed]);
  const lines = byItem && ticket ? payableLines(ticket, taken) : [];
  const share = byItem ? selectedDue(lines, selection, left) : parts ? splitShare(left, parts - paid) : 0;
  const person = byItem ? t('Seçilen kalemler', 'Selected items') : t('Kişi', 'Person') + ' ' + (paid + 1) + '/' + parts;
  const money = (value: number) => <bdi dir="ltr">{fmtMoney(value)}</bdi>;

  const progress = `${t('Alındı', 'Received')} ${byItem ? fmtMoney(received) : `${paid}/${parts}`}`;
  function finish() {
    if (busy || lock.current) return;
    const remaining = !changed && ticket?.id === start.id ? ` · ${t('Kalan', 'Remaining')} ${fmtMoney(left)}` : '';
    onClose(paid && (parts || byItem) ? progress + remaining : undefined);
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
          if (byItem) {
            const now = take(taken, lines, selection);
            remember(next, now);
            setTaken(now);
            setSelection(NO_SELECTION);
            setReceived(received + share);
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
    <Dialog open onClose={busy ? undefined : finish} aria-labelledby={title} fullWidth maxWidth={byItem ? 'sm' : 'xs'}>
      <DialogTitle id={title} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>
        {byItem ? t('Ürüne göre böl', 'Split by item') : parts ? t('Eşit böl', 'Split equally') : t('Kaç kişiye bölünsün?', 'How many people?')}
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
            {lost && !paid && <Alert severity="info">{t('Hangi ürünün ödendiği bilgisi sıfırlandı; kalan tutar doğru.', 'Which items were paid is no longer known. The remaining amount is correct.')}</Alert>}
            {!shared && <Alert severity="warning">{t('Bu değişiklik öbür kasalarda görünmez. Hesabı bu kasadan alın.', 'Other registers cannot see this change. Take all payments here.')}</Alert>}
            {!parts && <ToggleButtonGroup exclusive fullWidth value={byItem} disabled={busy} aria-label={t('Bölme biçimi', 'Split method')}
              onChange={(_, v) => { if (v === 'together') return onTogether?.(); if (v !== null) { setByItem(v); setSelection(NO_SELECTION); setPaid(0); setReceived(0); setLast(null); setError(''); } }}>
              <ToggleButton value={false} disabled={left < 2} sx={{ minHeight: 48, textTransform: 'none' }}>{t('Eşit böl', 'Split equally')}</ToggleButton>
              <ToggleButton value sx={{ minHeight: 48, textTransform: 'none' }}>{t('Ürüne göre', 'By item')}</ToggleButton>
              {onTogether && !paid && <ToggleButton value="together" sx={{ minHeight: 48, textTransform: 'none' }}>{t('Başka hesapla', 'With another bill')}</ToggleButton>}
            </ToggleButtonGroup>}
            {byItem ? <>
              {last && <Alert severity="success" role="status">
                {t('Alındı', 'Received')} {money(last.amount)} · {t('Para üstü', 'Change')} {money(last.change)}
              </Alert>}
              <SplitPanel linesOnly lineImage={lineImage} lines={lines} selection={selection} disabled={busy}
                onToggle={l => setSelection(toggleLine(selection, l))} onQty={(l, q) => setSelection(setLineQty(selection, l, q))}
                onSelectAll={() => setSelection(selectAllUnpaid(lines))} onClear={() => setSelection(NO_SELECTION)}
                split={null} onSaveGroups={() => undefined} onPayGroup={() => undefined} />
            </> : !parts ? <>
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
      <DialogActions sx={{ p: 2, flexWrap: 'wrap', gap: 1 }}>
        <Button sx={{ minHeight: 48 }} onClick={finish} disabled={busy}>
          {parts || (byItem && paid > 0) ? t('Bölmeyi bitir', 'End split') : t('Vazgeç', 'Cancel')}
        </Button>
        {!changed && byItem && methods.map(m => <Button key={m.id} variant="contained" sx={{ minHeight: 52, fontSize: 16, flex: 1 }}
          disabled={busy || share <= 0} onClick={() => setSelected(m.id)}>{m.name} · {money(share)}</Button>)}
        {!changed && !parts && !byItem && <Button type="submit" form={title + '-form'} variant="contained"
          disabled={busy} sx={{ minHeight: 48, flex: 1 }}>{t('Böl', 'Split')}</Button>}
      </DialogActions>
    </Dialog>
  );
}
