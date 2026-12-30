/**
 * Cari (veresiye) müşteri seçimi: arama (ad/telefon), bakiye, limit rozeti,
 * "Yeni cari". Seçilen cariye PAY (ACCOUNT, partyId) gider; 422
 * ACCOUNT_LIMIT mesajı pencerede kalır ve yetkili PIN'iyle aşılabilir.
 */
import { RegisterTextField } from '../RegisterTextField';
import PersonAddAlt1OutlinedIcon from '@mui/icons-material/PersonAddAlt1Outlined';
import { Alert, Box, Button, ButtonBase, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack, Typography } from '@mui/material';
import { useEffect, useId, useRef, useState } from 'react';

import { useDs } from '../../../design/ds';
import { FONT_DISPLAY } from '../../../design/tokens';
import { fmtMoney } from '../../../lib/format';
import { errorCode } from '../../../lib/posTicketOps';
import type { PosApi } from '../posApi';
import { type Say, useSteadyText } from '../terminalLanguage';
import { useFocusRing } from '../ui';
import { CorporateCode, type CorporateLookup } from './CorporateCode';
import { listOf } from './directCommand';
import { payErrorText } from './paymentModel';

export interface PosAccount {
  qrTopUp?: boolean;
  topUpOptions?: { amounts: number[]; default?: number | null } | null;
  canDiscount?: boolean;
  fullDiscount?: boolean;
  id: string;
  name: string;
  phone?: string | null;
  /** Kuruş: artı alacaklı, eksi borçlu. */
  balance: number;
  allowNegative?: boolean;
  /** Kuruş; null: limitsiz. */
  creditLimit?: number | null;
  /** Sunucunun hesapladığı kalan limit (kuruş). */
  remainingLimit?: number | null;
}

/** "Limit ₺500 · kalan ₺320", "Veresiye kapalı", "Limitsiz". */
export function limitText(a: PosAccount, tr: Say, currency?: string): { text: string; tone: 'ok' | 'warn' | 'crit' } {
  if (a.allowNegative === false) return { text: a.balance > 0 ? tr('Ön ödemeli · {amount}', 'Prepaid · {amount}', { amount: fmtMoney(a.balance, currency) }) : tr('Veresiye kapalı', 'Credit off'), tone: a.balance > 0 ? 'ok' : 'crit' };
  if (typeof a.creditLimit === 'number') {
    const left = typeof a.remainingLimit === 'number' ? a.remainingLimit : a.balance + a.creditLimit;
    return { text: tr('Limit {limit} · kalan {left}', 'Limit {limit} · {left} left', { limit: fmtMoney(a.creditLimit, currency), left: fmtMoney(Math.max(0, left), currency) }), tone: left <= 0 ? 'crit' : left < a.creditLimit * 0.2 ? 'warn' : 'ok' };
  }
  return { text: tr('Limitsiz', 'No limit'), tone: 'ok' };
}

export function AccountPicker({
  api,
  amount,
  currency,
  onPick,
  onCorporate,
  ticketId,
  onClose,
}: {
  api: PosApi;
  amount: number;
  currency?: string;
  /** Anlaşmalı şirket çalışanı kodu alanı; verilmezse alan görünmez. */
  onCorporate?(r: CorporateLookup, code: string, payAmount: number, override: boolean): Promise<void>;
  ticketId?: string | null;
  /** Seçilen cariye ödemeyi gönderir; hata fırlatırsa pencere gösterir. `override`: yetkili onayıyla limit aşımı. */
  onPick(a: PosAccount, override?: boolean): Promise<void>;
  onClose(): void;
}) {
  const tr = useSteadyText();
  const ds = useDs();
  const ring = useFocusRing();
  const titleId = useId();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<PosAccount[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ text: string; account: PosAccount; limit: boolean } | null>(null);
  const [selection, setSelection] = useState<{ account: PosAccount; override: boolean } | null>(null);
  const sending = useRef(false);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let live = true;
    setLoading(true);
    const t = setTimeout(() => {
      api.pickAccounts(q.trim()).then(
        (r) => {
          if (!live) return;
          setRows(listOf<PosAccount>(r, 'accounts', 'items', 'rows'));
          setLoadError(null);
          setLoading(false);
        },
        (err) => {
          if (!live) return;
          setLoadError(payErrorText(err, tr));
          setLoading(false);
        },
      );
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [api, q, tr]);

  const pick = async (a: PosAccount, override = false) => {
    if (sending.current) return;
    sending.current = true;
    setSelection(null);
    setBusy(a.id);
    setError(null);
    try {
      await onPick(a, override);
    } catch (err) {
      setError({ text: payErrorText(err, tr), account: a, limit: errorCode(err) === 'ACCOUNT_LIMIT' });
    } finally {
      sending.current = false;
      setBusy(null);
    }
  };

  return (
    <Dialog open onClose={busy ? undefined : onClose} aria-labelledby={titleId} fullWidth maxWidth="sm">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700 }}>
        {tr('Cariye yaz', 'Charge to account')} · {fmtMoney(amount, currency)}
      </DialogTitle>
      <DialogContent>
        <Stack direction="row" spacing={1} sx={{ mb: 1.5, mt: 0.5 }}>
          <RegisterTextField label={tr('Cari ara (ad ya da telefon)', 'Search accounts (name or phone)')} value={q} onValue={v => { setQ(v); setError(null); setRows(null); setLoading(true); }} autoFocus fullWidth autoComplete="off" />
          <Button variant="outlined" color="inherit" startIcon={<PersonAddAlt1OutlinedIcon />} onClick={() => setCreating((v) => !v)} sx={{ minHeight: 56, flex: 'none', borderColor: ds.line2 }}>
            {tr('Yeni cari', 'New account')}
          </Button>
        </Stack>
        {onCorporate && <CorporateCode currency={currency} api={api} ticketId={ticketId} amount={amount} disabled={!!busy} onPay={onCorporate} />}
        {creating && <NewAccount api={api} onCreated={(acc) => {
          setCreating(false);
          setRows((r) => [acc, ...(r ?? [])]);
        }} />}
        {loadError && (
          <Alert severity="error" sx={{ mb: 1 }}>
            {loadError}
          </Alert>
        )}
        {error && (
          <Alert
            severity="error"
            sx={{ mb: 1 }}
            action={
              error.limit ? (
                <Button color="inherit" size="small" onClick={() => setSelection({ account: error.account, override: true })} disabled={!!busy} sx={{ minHeight: 40, fontWeight: 700 }}>
                  {tr('Yetkili onayıyla yaz', 'Charge with manager approval')}
                </Button>
              ) : undefined
            }
          >
            {error.text}
          </Alert>
        )}
        {loading && !rows ? (
          <Box sx={{ display: 'grid', placeItems: 'center', py: 4 }}>
            <CircularProgress aria-label={tr('Cariler yükleniyor', 'Loading accounts')} />
          </Box>
        ) : !rows?.length ? (
          <Typography color="text.secondary" sx={{ textAlign: 'center', py: 4 }}>
            {q.trim() ? tr('Eşleşen cari yok. "Yeni cari" ile ekleyin.', 'No matching account. Add one with “New account”.') : tr('Cari hesap yok. "Yeni cari" ile ekleyin.', 'No accounts yet. Add one with “New account”.')}
          </Typography>
        ) : (
          <Box component="ul" aria-label={tr('Cariler', 'Accounts')} sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 0.75 }}>
            {rows.map((a) => {
              const lim = limitText(a, tr, currency);
              return (
                <Box component="li" key={a.id}>
                  <ButtonBase
                    onClick={() => { setError(null); setSelection({ account: a, override: false }); }}
                    disabled={!!busy}
                    aria-label={tr('{name}, bakiye {amount}, {limit}', '{name}, balance {amount}, {limit}', { name: a.name, amount: fmtMoney(a.balance, currency), limit: lim.text })}
                    sx={{ width: '100%', minHeight: 56, px: 1.5, py: 1, gap: 1, justifyContent: 'flex-start', textAlign: 'left', border: `1px solid ${ds.line}`, borderRadius: '12px', ...ring }}
                  >
                    <Box sx={{ flex: 1, minWidth: 0 }}>
                      <Typography sx={{ fontWeight: 700 }} noWrap>
                        {a.name}
                      </Typography>
                      <Typography variant="body2" color="text.secondary">
                        {a.phone ?? '—'}
                      </Typography>
                    </Box>
                    <Stack alignItems="flex-end" spacing={0.5}>
                      <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', color: a.balance < 0 ? ds.crit : ds.ink }}>{fmtMoney(a.balance, currency)}</Typography>
                      <Chip
                        size="small"
                        label={lim.text}
                        sx={{ bgcolor: lim.tone === 'crit' ? ds.critSoft : lim.tone === 'warn' ? ds.warnSoft : ds.surface2, color: lim.tone === 'crit' ? ds.crit : lim.tone === 'warn' ? ds.warn : ds.ink2, fontWeight: 600 }}
                      />
                    </Stack>
                    {busy === a.id && <CircularProgress size={20} aria-label={tr('Gönderiliyor', 'Sending')} />}
                  </ButtonBase>
                </Box>
              );
            })}
          </Box>
        )}
        <Stack direction="row" sx={{ mt: 2 }}>
          <Button onClick={onClose} disabled={!!busy} sx={{ minHeight: 48 }}>
            {tr('Vazgeç', 'Cancel')}
          </Button>
        </Stack>
      </DialogContent>
      {selection && <Dialog open fullWidth maxWidth="xs" onClose={() => setSelection(null)}
        aria-labelledby={titleId + '-confirm'} aria-describedby={titleId + '-detail'}>
        <DialogTitle id={titleId + '-confirm'}>{tr('Cari hesaba yazılsın mı?', 'Charge to the customer account?')}</DialogTitle>
        <DialogContent id={titleId + '-detail'}>
          <Stack spacing={1}>
            <Typography variant="h6" sx={{ overflowWrap: 'anywhere' }}>{selection.account.name}</Typography>
            {selection.account.phone && <Typography>{selection.account.phone}</Typography>}
            <Typography variant="h5" fontWeight={700}>{fmtMoney(amount, currency)}</Typography>
            <Typography>{tr('Bu tutar müşterinin hesabına borç olarak yazılacak. Nakit veya kart tahsilatı yapılmayacak.', 'This amount will be added to the customer’s debt. No cash or card payment will be taken.')}</Typography>
            {selection.override && <Alert severity="warning">{tr('Cari limit aşılıyor. Yetkili onayı gerekiyor.', 'Over the account limit. Manager approval is required.')}</Alert>}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button autoFocus sx={{ minHeight: 48 }} onClick={() => setSelection(null)}>{tr('Geri dön', 'Go back')}</Button>
          <Button variant="contained" disabled={!!busy} sx={{ minHeight: 48 }}
            onClick={() => void pick(selection.account, selection.override)}>
            {selection.override ? tr('Yetkili onayına geç', 'Continue to approval') : tr('Hesaba yaz', 'Charge to account')}
          </Button>
        </DialogActions>
      </Dialog>}
    </Dialog>
  );
}

export function NewAccount({ api, onCreated }: { api: PosApi; onCreated(account: PosAccount): void }) {
  const tr = useSteadyText();
  const [name, setName] = useState('');
  const [surname, setSurname] = useState('');
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const valid = name.trim() && surname.trim() && /^\d{7,15}$/.test(phone.replace(/\D/g, ''));
  async function create() {
    if (!valid || busy) return;
    setBusy(true);
    try {
      const result = await api.createAccount({ name: name.trim(), surname: surname.trim(), phone: phone.trim() }) as PosAccount | { account: PosAccount };
      onCreated('account' in result ? result.account : result);
    } catch (e) {
      setError(payErrorText(e, tr));
    } finally {
      setBusy(false);
    }
  }
  return <Stack spacing={1} sx={{ my: 1 }}>
    <Stack direction="row" spacing={1}>
      <RegisterTextField label={tr('Ad', 'First name')} required value={name} onValue={v => setName(v)} size="small" />
      <RegisterTextField label={tr('Soyad', 'Last name')} required value={surname} onValue={v => setSurname(v)} size="small" />
    </Stack>
    <RegisterTextField label={tr('Telefon', 'Phone')} required type="tel" mode="tel" value={phone} onValue={v => setPhone(v)} size="small" />
    {error && <Alert severity="error">{error}</Alert>}
    <Button variant="contained" onClick={() => void create()} disabled={!valid || busy}>{tr('Ekle', 'Add')}</Button>
  </Stack>;
}
