/**
 * POS-4b: elle kampanya ve kupon.
 *
 * - `PromoDialog` (adisyon menüsü › Kampanya / kupon): şubede elle seçilen
 *   kampanyalar (`GET /pos/terminal/promotions?ticketId=`); uygun olanlar
 *   seçilir (`APPLY_PROMOTION {promotionId}`), uygun olmayanlarda neden yazar;
 *   seçili olan kaldırılır (`REMOVE_PROMOTION`); kupon kodu girilir
 *   (`APPLY_PROMOTION {couponCode}`, hata nedenleri Türkçe).
 * - `CampaignChoiceDialog` (Kardo "Kampanya seçiniz"): ürün eklenince onu
 *   kapsayan elle kampanyalar; seçilen uygulanır, "Kampanyasız ekle" hiçbir
 *   komut göndermez.
 */
import LocalOfferOutlinedIcon from '@mui/icons-material/LocalOfferOutlined';
import SellOutlinedIcon from '@mui/icons-material/SellOutlined';
import { Alert, Box, Button, ButtonBase, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField, Typography } from '@mui/material';
import { useCallback, useLayoutEffect, useId, useRef, useState } from 'react';

import { useDs } from '../../design/ds';
import { FONT_DISPLAY } from '../../design/tokens';
import { fmtMoney } from '../../lib/format';
import { useItemCurrency } from './itemCurrency';
import type { ManualPromotion, Ticket, TicketCommand } from '../../lib/pos';
import { useLanguage } from './terminalLanguage';
import { opsErrorText } from '../../lib/posTicketOps';
import type { TerminalPromotions } from './posApi';
import { moneyText } from './TicketOpsView';
import { Kbd, srOnly, useFocusRing } from './ui';

type Say = ReturnType<typeof useLanguage>['t'];
const endText = (iso: string | null, language: string, t: Say, timeZone = 'Europe/Istanbul') => {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : t('{date} tarihine kadar', 'until {date}', { date: d.toLocaleDateString(language === 'tr' ? 'tr-TR' : language, { day: 'numeric', month: 'long', timeZone }) });
};

/** Kampanya satırı: ad, açıklama, indirim ya da neden. */
function PromoRow({ p, action, disabled, busy, onAction, autoFocus }: { p: ManualPromotion; action: string; disabled?: boolean; busy?: boolean; onAction(): void; autoFocus?: boolean }) {
  const { language, t } = useLanguage();
  const currency = useItemCurrency();
  const ds = useDs();
  const ring = useFocusRing();
  const ok = p.eligible !== false;
  const effect = p.eligible && p.amount > 0 ? `−${fmtMoney(p.amount, currency)}` : null;
  const why = !ok ? moneyText(p.reason ?? t('Koşul sağlanmadı.', 'The condition is not met.')) : null;
  return (
    <Box component="li" sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5, p: 1.25, borderRadius: '12px', border: `1px solid ${ds.line2}`, bgcolor: p.selected ? ds.goodSoft : ds.surface, opacity: disabled && !p.selected ? 0.6 : 1 }}>
      <SellOutlinedIcon sx={{ color: p.selected ? ds.good : ok ? ds.accent : ds.ink3 }} aria-hidden />
      <Box sx={{ flex: '1 1 130px', minWidth: 0, overflowWrap: 'anywhere' }}>
        <Typography fontWeight={700} sx={{ lineHeight: 1.25 }}>
          {p.name}
          {effect && (
            <Box component="span" sx={{ ml: 1, color: ds.good, fontVariantNumeric: 'tabular-nums' }}>
              {effect}
            </Box>
          )}
        </Typography>
        {p.description && (
          <Typography variant="body2" color="text.secondary">
            {p.description}
          </Typography>
        )}
        {why && (
          <Typography variant="body2" sx={{ color: ds.warn }}>
            {p.selected ? t('Şu an uygulanmıyor:', 'Not applied right now:') : t('Uygun değil:', 'Not eligible:')}{' '}
            {why}
          </Typography>
        )}
        {endText(p.endsAt, language, t, p.timezone) && (
          <Typography variant="caption" color="text.secondary">
            {endText(p.endsAt, language, t, p.timezone)}
          </Typography>
        )}
      </Box>
      <Button
        variant={p.selected ? 'outlined' : 'contained'}
        color={p.selected ? 'inherit' : 'primary'}
        disabled={disabled || busy}
        onClick={onAction}
        autoFocus={autoFocus}
        aria-label={`${p.name}: ${action}${why && !p.selected ? ` (${t('uygun değil: {why}', 'not eligible: {why}', { why })})` : ''}`}
        sx={{ minHeight: 48, minWidth: 96, flex: { xs: '1 0 96px', sm: 'none' }, fontWeight: 700, borderColor: ds.line2, ...ring }}
      >
        {busy ? <CircularProgress size={20} color="inherit" aria-label={t('Gönderiliyor', 'Sending')} /> : action}
      </Button>
    </Box>
  );
}

export function PromoDialog({
  ticket,
  load,
  run,
  blocked,
  offline = false,
  onClose,
}: {
  ticket: Ticket;
  load(): Promise<TerminalPromotions>;
  /** Komutu gönderir (onay gerekirse onay penceresi); hata fırlatırsa pencere gösterir. */
  run(cmd: TicketCommand, done: string): Promise<boolean>;
  blocked?: string | null;
  /** Kodun başka kasada kullanılmadığı bağlantı olmadan doğrulanamaz. */
  offline?: boolean;
  onClose(): void;
}) {
  const { language, t } = useLanguage();
  const currency = useItemCurrency();
  const ds = useDs();
  const titleId = useId();
  const [data, setData] = useState<TerminalPromotions | null>(null);
  const list = data?.promotions;
  const rights = ticket.customerLabel && !offline ? data?.customerRights : undefined;
  const request = useRef(0);
  const customerScope = useRef(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const sending = useRef(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;

  const reload = useCallback(async () => {
    const id = ++request.current;
    setData(null);
    setLoadError(null);
    setLoading(!offline);
    if (offline) return;
    try {
      const response = await loadRef.current();
      if (id === request.current) setData(response);
    } catch (err) {
      if (id === request.current) setLoadError(opsErrorText(err, t));
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [offline]);
  useLayoutEffect(() => {
    setCode('');
    setCodeError(null);
    setSaid('');
    return () => { customerScope.current++; };
  }, [ticket.id, ticket.customerLabel, ticket.customerName, offline]);
  // Başka kasadan eklenen kalem hakkı değiştirebilir, yazılmakta olan kodu silmemeli.
  useLayoutEffect(() => {
    setError(null);
    void reload();
    return () => { request.current++; };
  }, [reload, ticket.id, ticket.version, ticket.customerLabel, ticket.customerName]);

  const act = async (key: string, cmd: TicketCommand, done: string, onError: (text: string) => void) => {
    // Aynı çizimden önce iki kez gelen Enter için düğmenin kapanmasını bekleme.
    if (sending.current || blocked || offline) return;
    sending.current = true;
    const started = customerScope.current;
    setBusyId(key);
    setError(null);
    setCodeError(null);
    try {
      if (await run(cmd, done) && started === customerScope.current) {
        setSaid(done);
        if (cmd.type === 'APPLY_PROMOTION' && cmd.couponCode) setCode('');
        await reload();
      }
    } catch (err) {
      if (started === customerScope.current) onError(opsErrorText(err, t));
    } finally {
      sending.current = false;
      setBusyId(null);
    }
  };

  // Seçimden sonra kapanan veya süresi dolan kampanya da kaldırılabilsin.
  const missing = (ticket.promotions ?? []).filter((n) => n.selected && n.mode === 'MANUAL' && !list?.some((p) => p.id === n.promotionId));
  const manual: ManualPromotion[] = [
    ...(list ?? []),
    ...missing.map((n) => ({ id: n.promotionId, name: n.name, description: null, selected: true, eligible: n.applied, amount: n.amount, reason: n.applied ? null : n.text, itemIds: [], categoryIds: [], endsAt: null })),
  ];
  const selected = manual.filter((p) => p.selected);
  const others = manual.filter((p) => !p.selected);
  // Kuponla seçilenler elle kampanya listesinde yok: adisyonun promosyon notlarından.
  const coupons = (ticket.promotions ?? []).filter((n) => n.selected && n.mode === 'COUPON');
  const submitCode = () => {
    const c = code.trim();
    if (offline) return;
    if (!c) return setCodeError(t('Kupon kodunu yazın.', 'Enter the coupon code.'));
    void act('coupon', { type: 'APPLY_PROMOTION', couponCode: c }, t('Kupon uygulandı: {code}.', 'Coupon applied: {code}.', { code: c.toUpperCase() }), setCodeError);
  };

  return (
    <Dialog open onClose={busyId ? undefined : onClose} aria-labelledby={titleId} fullWidth maxWidth="sm">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0.5, display: 'flex', alignItems: 'center', gap: 1 }}>
        <LocalOfferOutlinedIcon sx={{ color: ds.accent }} aria-hidden />
        {t('Kampanya / kupon', 'Promotion / coupon')}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {ticket.tableName ? `${ticket.tableName} · ` : ''}#{ticket.number} · {fmtMoney(ticket.total, currency)}. {t('Otomatik kampanyalar kendiliğinden uygulanır; burada elle seçilenler ve kuponlar var.', 'Automatic promotions apply by themselves; here you find manual promotions and coupons.')}
        </Typography>
        <Box role="status" aria-live="polite" sx={srOnly}>
          {said}
        </Box>
        {blocked && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            {blocked}
          </Alert>
        )}
        {offline && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            {t('Bağlantı yokken kupon kodu girilemez: kodun başka kasada kullanılmadığı doğrulanamıyor.', 'Coupon codes cannot be entered without a connection: we cannot check that the code was not used on another till.')}
          </Alert>
        )}
        {error && (
          <Alert severity="error" role="alert" sx={{ mb: 1.5 }}>
            {error}
          </Alert>
        )}

        <Box component="form" onSubmit={(e) => { e.preventDefault(); submitCode(); }} sx={{ display: 'flex', flexDirection: { xs: 'column', sm: 'row' }, gap: 1, alignItems: { xs: 'stretch', sm: 'flex-start' }, mb: 2 }}>
          <TextField
            label={t('Kupon kodu', 'Coupon code')}
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase().slice(0, 32));
              setCodeError(null);
            }}
            fullWidth
            disabled={offline || !!busyId}
            autoComplete="off"
            error={!!codeError}
            helperText={codeError ?? ' '}
            slotProps={{ htmlInput: { autoCapitalize: 'characters', spellCheck: false }, formHelperText: { role: codeError ? 'alert' : undefined } as object }}
          />
          <Button type="submit" variant="contained" disabled={!!busyId || !!blocked || offline} sx={{ minHeight: 48, minWidth: 128, fontWeight: 700 }}>
            {busyId === 'coupon' ? <CircularProgress size={20} color="inherit" aria-label={t('Gönderiliyor', 'Sending')} /> : t('Kuponu uygula', 'Apply coupon')}
          </Button>
        </Box>

        {!!rights?.length && (
          <Box component="section" aria-label={t('Kampanyaları ve kalan hakkı', 'Promotions and remaining uses')} sx={{ mb: 2 }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between" spacing={1}>
              <Typography component="h3" fontWeight={700}>{t('Kampanyaları ve kalan hakkı', 'Promotions and remaining uses')}</Typography>
              <Button onClick={() => void reload()} disabled={!!busyId} sx={{ minHeight: 44 }}>{t('Yenile', 'Refresh')}</Button>
            </Stack>
            <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0 }}>
              {rights.map(r => (
                <Box component="li" key={r.id} sx={{ borderTop: `1px solid ${ds.line}`, py: 1, display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', gap: 1 }}>
                  <Box sx={{ flex: '1 1 150px', minWidth: 0, overflowWrap: 'anywhere' }}>
                    <Typography fontWeight={600}>{r.name}</Typography>
                    <Typography variant="body2" color="text.secondary">
                      {[r.personal && t('Kişiye özel', 'Personal'), r.limitDays && t('son {n} gün içinde', 'within the last {n} days', { n: r.limitDays }),
                        r.applyMode === 'AUTO' ? t('Otomatik', 'Automatic') : r.applyMode === 'COUPON' ? t('Kupon', 'Coupon') : t('Elle', 'Manual'),
                        endText(r.endsAt, language, t)].filter(Boolean).join(' · ')}
                    </Typography>
                  </Box>
                  <Typography fontWeight={700} color={r.left === 0 ? ds.warn : ds.ink} sx={{ fontVariantNumeric: 'tabular-nums' }}>
                    {r.left === null ? t('Sınırsız', 'Unlimited') : t('Kalan hak: {n}', 'Uses left: {n}', { n: r.left })}
                  </Typography>
                </Box>
              ))}
            </Box>
          </Box>
        )}

        {coupons.length > 0 && (
          <Box component="ul" aria-label={t('Uygulanan kuponlar', 'Applied coupons')} sx={{ listStyle: 'none', m: 0, p: 0, mb: 2, display: 'grid', gap: 1 }}>
            {coupons.map((n) => (
              <PromoRow
                key={n.promotionId}
                p={{ id: n.promotionId, name: `${t('Kupon', 'Coupon')}: ${n.name}`, description: null, selected: true, eligible: n.applied, amount: n.amount, reason: n.applied ? null : n.text, itemIds: [], categoryIds: [], endsAt: null }}
                action={t('Kaldır', 'Remove')}
                busy={busyId === n.promotionId}
                disabled={offline || !!blocked || (!!busyId && busyId !== n.promotionId)}
                onAction={() => void act(n.promotionId, { type: 'REMOVE_PROMOTION', promotionId: n.promotionId }, t('{name} kaldırıldı.', '{name} removed.', { name: n.name }), setError)}
              />
            ))}
          </Box>
        )}

        {offline ? null : loading && !list ? (
          <Box sx={{ display: 'grid', placeItems: 'center', py: 3 }}>
            <CircularProgress aria-label={t('Kampanyalar yükleniyor', 'Loading promotions')} />
          </Box>
        ) : loadError ? (
          <Alert
            severity="error"
            action={
              <Button color="inherit" size="small" onClick={() => void reload()} sx={{ minHeight: 44 }}>
                {t('Yeniden dene', 'Try again')}
              </Button>
            }
          >
            {t('Kampanyalar alınamadı.', 'Promotions could not be loaded.')} {loadError}
          </Alert>
        ) : !manual.length && rights?.length ? null : !manual.length ? (
          <Typography color="text.secondary" sx={{ py: 1 }}>
            {t('Bu şubede elle seçilen kampanya yok. Kampanyalar Panel › Satış ekranı › Promosyonlar bölümünden tanımlanır.', 'This branch has no manual promotions. Add them in Panel › Point of sale › Promotions.')}
          </Typography>
        ) : (
          <Stack spacing={2}>
            {selected.length > 0 && (
              <Box component="section" aria-label={t('Seçili kampanyalar', 'Selected promotions')}>
                <Typography fontWeight={700} sx={{ mb: 1, color: ds.ink2 }}>
                  {t('Seçili', 'Selected')}
                </Typography>
                <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1 }}>
                  {selected.map((p) => (
                    <PromoRow key={p.id} p={p} action={t('Kaldır', 'Remove')} busy={busyId === p.id} disabled={!!blocked || (!!busyId && busyId !== p.id)} onAction={() => void act(p.id, { type: 'REMOVE_PROMOTION', promotionId: p.id }, t('{name} kaldırıldı.', '{name} removed.', { name: p.name }), setError)} />
                  ))}
                </Box>
              </Box>
            )}
            {others.length > 0 && (
              <Box component="section" aria-label={t('Kampanyalar', 'Promotions')}>
                <Typography fontWeight={700} sx={{ mb: 1, color: ds.ink2 }}>
                  {t('Kampanyalar', 'Promotions')}
                </Typography>
                <Box component="ul" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1 }}>
                  {others.map((p) => (
                    <PromoRow
                      key={p.id}
                      p={p}
                      action={t('Seç', 'Select')}
                      busy={busyId === p.id}
                      disabled={!!blocked || p.eligible === false || (!!busyId && busyId !== p.id)}
                      onAction={() => void act(p.id, { type: 'APPLY_PROMOTION', promotionId: p.id }, t('{name} uygulandı.', '{name} applied.', { name: p.name }), setError)}
                    />
                  ))}
                </Box>
              </Box>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5, borderTop: `1px solid ${ds.line}` }}>
        <Button onClick={onClose} disabled={!!busyId} sx={{ minHeight: 48, minWidth: 140 }} aria-keyshortcuts="Escape">
          {t('Kapat', 'Close')} <Kbd sx={{ ml: 1 }}>Esc</Kbd>
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Ürün eklenince "Kampanya seçiniz": seçilen kampanya uygulanır; "Kampanyasız ekle" komut göndermez. */
export function CampaignChoiceDialog({
  itemName,
  choices,
  onPick,
  onSkip,
}: {
  itemName: string;
  choices: ManualPromotion[];
  /** Hata fırlatırsa pencere gösterir. */
  onPick(p: ManualPromotion): Promise<void>;
  onSkip(): void;
}) {
  const { t } = useLanguage();
  const currency = useItemCurrency();
  const ds = useDs();
  const ring = useFocusRing();
  const titleId = useId();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pick = async (p: ManualPromotion) => {
    if (busy) return;
    setBusy(p.id);
    setError(null);
    try {
      await onPick(p);
    } catch (err) {
      setError(opsErrorText(err, t));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Dialog open onClose={busy ? undefined : onSkip} aria-labelledby={titleId} aria-describedby={`${titleId}-d`} fullWidth maxWidth="sm">
      <DialogTitle id={titleId} sx={{ fontFamily: FONT_DISPLAY, fontWeight: 700, pb: 0.5 }}>
        {t('Kampanya seçiniz', 'Choose a promotion')}
      </DialogTitle>
      <DialogContent>
        <Typography id={`${titleId}-d`} variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {t('{name} eklendi. Bu ürün için geçerli bir kampanya seçin ya da kampanyasız devam edin.', '{name} added. Choose a promotion for this item or continue without one.', { name: itemName })}
        </Typography>
        {error && (
          <Alert severity="error" role="alert" sx={{ mb: 1.5 }}>
            {error}
          </Alert>
        )}
        <Box component="ul" aria-label={t('Kampanyalar', 'Promotions')} sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1 }}>
          {choices.map((p, i) => {
            const ok = p.eligible !== false;
            return (
              <li key={p.id}>
                <ButtonBase
                  autoFocus={i === 0}
                  disabled={!!busy}
                  onClick={() => void pick(p)}
                  aria-label={`${p.name}${p.eligible && p.amount > 0 ? `, −${fmtMoney(p.amount, currency)}` : ''}${!ok ? `, ${t('şimdilik uygulanmıyor: {why}', 'not applied yet: {why}', { why: p.reason ?? t('koşul sağlanmadı', 'the condition is not met') })}` : ''}`}
                  sx={{ width: '100%', display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-start', textAlign: 'left', gap: 1.5, p: 1.5, minHeight: 64, borderRadius: '12px', border: `2px solid ${ok ? ds.accent : ds.line2}`, bgcolor: ok ? ds.accentSoft : ds.surface, ...ring }}
                >
                  <SellOutlinedIcon sx={{ color: ok ? ds.accent : ds.ink3 }} aria-hidden />
                  <Box sx={{ flex: '1 1 130px', minWidth: 0, overflowWrap: 'anywhere' }}>
                    <Typography fontWeight={700}>{p.name}</Typography>
                    {p.description && (
                      <Typography variant="body2" color="text.secondary">
                        {p.description}
                      </Typography>
                    )}
                    {!ok && (
                      <Typography variant="body2" sx={{ color: ds.warn }}>
                        {t('Şimdilik uygulanmıyor: {why}. Seçilirse koşul sağlanınca uygulanır.', 'Not applied yet: {why}. If selected, it applies once the condition is met.', { why: moneyText(p.reason ?? t('koşul sağlanmadı', 'the condition is not met')) })}
                      </Typography>
                    )}
                  </Box>
                  {busy === p.id ? (
                    <CircularProgress size={20} aria-label={t('Gönderiliyor', 'Sending')} />
                  ) : p.eligible && p.amount > 0 ? (
                    <Typography fontWeight={700} sx={{ color: ds.good, fontVariantNumeric: 'tabular-nums' }}>
                      −{fmtMoney(p.amount, currency)}
                    </Typography>
                  ) : null}
                </ButtonBase>
              </li>
            );
          })}
        </Box>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 1.5, borderTop: `1px solid ${ds.line}` }}>
        <Button onClick={onSkip} disabled={!!busy} variant="outlined" color="inherit" sx={{ minHeight: 52, flex: 1, borderColor: ds.line2, fontWeight: 700 }} aria-keyshortcuts="Escape">
          {t('Kampanyasız ekle', 'Add without promotion')} <Kbd sx={{ ml: 1 }}>Esc</Kbd>
        </Button>
      </DialogActions>
    </Dialog>
  );
}
