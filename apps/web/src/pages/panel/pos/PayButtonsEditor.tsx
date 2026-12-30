import { buttonMethod } from '../../../lib/posPaymentMethod';
import type { PosPaymentMethodRow } from '../../../lib/pos';
import { validSequence } from '../../pos/payment/payButtonRun';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import { useLayoutEffect, useRef, useState } from 'react';
import { Alert, Autocomplete, Button, FormControlLabel, IconButton, Paper, Stack, Switch, TextField, Typography } from '@mui/material';
import { t } from '../../../i18n';
import type { PayButton, PayButtonFor, PayStep } from '../../../lib/posFloor';
import { payButtonSx } from '../../../lib/payButtonLook';
import { colorName, RULE_COLORS } from './settingsLayers';
import { usePosOps } from '../../../lib/posOps';
import { usePosPaymentMethods } from '../../../lib/posPanel';

export function buttonProblem(buttons: PayButton[] = [], methods?: PosPaymentMethodRow[]) {
  const seen = new Set<string>();
  for (const { name, steps } of buttons) {
    if (!validSequence(steps)) return t('Ödeme düğmesinin adımları geçersiz.');
    const key = name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr');
    if (!key || key.length > 30) return t('Ödeme düğmesinin adı 1 ile 30 karakter arasında olmalı.');
    if (seen.has(key)) return t('Aynı ödeme düğmesi adı iki kez yazılmış.');
    seen.add(key);
    for (const step of steps) {
      if (step.type === 'PAY' && !step.paymentMethodId) return t('Ödeme yöntemi seçin.');
      if (step.type === 'PAY' && methods) {
        const m = methods.find(row => row.id === step.paymentMethodId && !row.archived);
        if (!m || !buttonMethod(m)) return name + ' · ' + t('Seçim kullanılamıyor');
        if (steps.some(s => s.type === 'DRAWER') && !m.openDrawer) {
          return name + ' · ' + t('Bu yöntem çekmeceyi açamaz. Çekmece adımını kaldırın veya yöntemi değiştirin.');
        }
      }
      if (step.type === 'DISCOUNT' && !step.discountId) return t('İndirim seçin.');
      if (step.type === 'CONFIRM' && !step.text.trim()) return t('Onay sorusunu yazın.');
    }
  }
  return null;
}

const phase = (step: PayStep) => {
  switch (step.type) {
    case 'PAY': return 1;
    case 'DRAWER': case 'PRINT': return 2;
    case 'GO': return 3;
    default: return 0;
  }
};

export function PayButtonsEditor({ businessId, buttons, choices, disabled, onChange }: {
  choices?: PayButtonFor; businessId: string; buttons: PayButton[]; disabled: boolean; onChange(buttons: PayButton[]): void;
}) {
  const [open, setOpen] = useState(false);
  const arrows = useRef<(HTMLButtonElement | null)[]>([]);
  const pendingFocus = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (pendingFocus.current === null) return;
    arrows.current[pendingFocus.current]?.focus();
    pendingFocus.current = null;
  }, [buttons]);
  const shift = (from: number, direction: -1 | 1) => {
    const to = from + direction;
    if (disabled || to < 0 || to >= buttons.length) return;
    const next = [...buttons];
    [next[from], next[to]] = [next[to], next[from]];
    // Uçta aynı yön kapanır. Odağı taşınan düğmenin kullanılabilir okunda tut.
    const down = to === 0 || (direction === 1 && to < buttons.length - 1);
    pendingFocus.current = 2 * to + Number(down);
    onChange(next);
  };
  const methods = usePosPaymentMethods(open ? businessId : undefined);
  const ops = usePosOps(open && buttons.some(b => b.steps.some(s => s.type === 'DISCOUNT')) ? businessId : undefined);
  const extras: [PayStep, string][] = [
    [{ type: 'CONFIRM', text: '' }, t('Onay sorusu')],
    [{ type: 'DISCOUNT', discountId: '' }, t('İndirim')],
    [{ type: 'SERVICE_CHARGE', action: 'APPLY' }, t('Servis ücreti')],
    [{ type: 'PRINT' }, t('Fiş yazdır')],
    [{ type: 'DRAWER' }, t('Çekmeceyi aç')],
    [{ type: 'GO', to: 'TABLES' }, t('Sonraki ekran')],
  ];
  const select = (label: string, value: string, choices: [string, string][], change: (id: string) => void) =>
    <TextField fullWidth select SelectProps={{ native: true }} InputLabelProps={{ shrink: true }} label={label}
      value={value} disabled={disabled} onChange={e => change(e.target.value)}>
      <option value="" disabled>{t('Seçin')}</option>
      {value && !choices.some(([id]) => id === value) && <option value={value} disabled>{t('Seçim kullanılamıyor')}</option>}
      {choices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
    </TextField>;
  const many = (label: string, hint: string, ids: string[] | undefined, options: { id: string; name: string }[], change: (ids?: string[]) => void) =>
    <Autocomplete multiple disableCloseOnSelect filterSelectedOptions disabled={disabled} options={options}
      value={(ids ?? []).map(id => options.find(o => o.id === id) ?? { id, name: t('Seçim kullanılamıyor') })}
      getOptionLabel={o => o.name} getOptionKey={o => o.id} isOptionEqualToValue={(a, b) => a.id === b.id} getOptionDisabled={() => (ids?.length ?? 0) >= 50}
      onChange={(_, values) => change(values.length ? values.map(o => o.id) : undefined)} noOptionsText={t('Seçenek yok')}
      renderInput={params => <TextField {...params} label={label} helperText={ids?.length ? undefined : hint} />} />;
  return <Stack spacing={2} sx={{ py: 2 }}>
    <Button variant="outlined" aria-expanded={open} onClick={() => setOpen(!open)}>{t('Ödeme düğmeleri')} ({buttons.length}/12)</Button>
    {open && <>
      <Typography variant="body2">{t('Adımlar yukarıdan aşağıya çalışır. Bir adım başarısız olursa işlem durur. Personelin yetkileri değişmez.')}</Typography>
      {methods.isError && <Alert severity="error" action={<Button onClick={() => void methods.refetch()}>{t('Tekrar dene')}</Button>}>{t('Ödeme yöntemleri yüklenemedi.')}</Alert>}
      {ops.isError && <Alert severity="error" action={<Button onClick={() => void ops.refetch()}>{t('Tekrar dene')}</Button>}>{t('İndirimler yüklenemedi.')}</Alert>}
      {buttons.map((button, i) => {
        const { steps } = button;
        const selectedId = steps.find(s => s.type === 'PAY')?.paymentMethodId;
        const canOpen = methods.data?.methods.some(m => m.id === selectedId && !m.archived && m.openDrawer);
        const update = (patch: Partial<PayButton>) => onChange(buttons.map((b, j) => i === j ? { ...button, ...patch } : b));
        const move = (index: number) => {
          const next = [...steps];
          [next[index - 1], next[index]] = [next[index], next[index - 1]];
          update({ steps: next });
        };
        return <Paper key={i} variant="outlined" sx={{ p: 2 }}>
          <Stack spacing={2}>
            {buttons.length > 1 && <Stack direction="row" alignItems="center" spacing={1}>
              <Typography variant="body2" sx={{ flex: 1 }}>{i + 1} / {buttons.length}</Typography>
              {([-1, 1] as const).map((dir, index) => {
                const action = dir === -1 ? t('Yukarı taşı') : t('Aşağı taşı');
                return <IconButton key={dir} ref={el => { arrows.current[2 * i + index] = el; }}
                  sx={{ width: 44, height: 44 }} title={action} aria-label={(button.name.trim() || i + 1) + ' · ' + action}
                  disabled={disabled || !buttons[i + dir]} onClick={() => shift(i, dir)}>
                  {dir === -1 ? <ArrowUpwardIcon /> : <ArrowDownwardIcon />}
                </IconButton>;
              })}
            </Stack>}
            <Stack direction="row" spacing={1}>
              <TextField fullWidth label={t('Düğme adı')} inputProps={{ maxLength: 30 }} disabled={disabled} value={button.name}
                onChange={e => update({ name: e.target.value })} />
              <Button color="error" disabled={disabled} onClick={() => onChange(buttons.filter((_, j) => j !== i))}>{t('Düğmeyi kaldır')}</Button>
            </Stack>
            {steps.map((s, k) => {
              const change = (step: PayStep) => update({ steps: steps.map((old, j) => k === j ? step : old) });
              return <Stack key={s.type} direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                <Typography>{k + 1}.</Typography>
                {s.type === 'PAY' && <>
                  {select(t('Ödeme yöntemi'), s.paymentMethodId, (methods.data?.methods ?? []).filter(m => !m.archived && buttonMethod(m)).map(m => [m.id, m.name]), paymentMethodId => change({ ...s, paymentMethodId }))}
                  <TextField label={t('Varsayılan ödeme notu')} fullWidth disabled={disabled} inputProps={{ maxLength: 140 }} value={s.note ?? ''} onChange={e => change({ ...s, note: e.target.value })} />
                </>}
                {s.type === 'CONFIRM' && <TextField fullWidth disabled={disabled} inputProps={{ maxLength: 140 }} label={t('Onay sorusu')} value={s.text} onChange={e => change({ ...s, text: e.target.value })} />}
                {s.type === 'DISCOUNT' && select(t('İndirim'), s.discountId, (ops.data?.discounts ?? []).filter(d => !d.archived).map(d => [d.id, d.name]), discountId => change({ ...s, discountId }))}
                {s.type === 'SERVICE_CHARGE' && select(t('Servis ücreti'), s.action, [['APPLY', t('Uygula')], ['REMOVE', t('Kaldır')]], action => change({ ...s, action: action === 'APPLY' ? action : 'REMOVE' }))}
                {s.type === 'GO' && select(t('Sonraki ekran'), s.to, [['TABLES', t('Masalar')], ['QUICK', t('Hızlı satış')], ['PIN', t('PIN ekranı')]], to => change({ ...s, to: to === 'TABLES' || to === 'QUICK' ? to : 'PIN' }))}
                {(s.type === 'PRINT' || s.type === 'DRAWER') && <Typography sx={{ flex: 1 }}>{s.type === 'PRINT' ? t('Fiş yazdır') : t('Çekmeceyi aç')}</Typography>}
                {k > 0 && phase(s) === phase(steps[k - 1]) && <Button disabled={disabled} onClick={() => move(k)}>{t('Yukarı taşı')}</Button>}
                {s.type !== 'PAY' && <Button disabled={disabled} onClick={() => update({ steps: steps.filter(v => v.type !== s.type) })}>{t('Adımı kaldır')}</Button>}
              </Stack>;
            })}
            <Stack direction="row" flexWrap="wrap" useFlexGap spacing={1}>
              {extras.filter(([step]) => !steps.some(v => v.type === step.type)).map(([step, label]) =>
                <Button key={step.type} disabled={disabled || (step.type === 'DRAWER' && !canOpen)} onClick={() => update({ steps: [...steps, step].sort((a, b) => phase(a) - phase(b)) })}>+ {label}</Button>)}
            </Stack>
            {choices && <>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
                <TextField select SelectProps={{ native: true }} InputLabelProps={{ shrink: true }} label={t('Düğme rengi')} sx={{ minWidth: 180 }}
                  disabled={disabled} value={button.color ?? ''} onChange={e => update({ color: e.target.value || undefined })}>
                  <option value="">{t('Kendi rengi')}</option>
                  {[...RULE_COLORS, ...(button.color && !RULE_COLORS.includes(button.color) ? [button.color] : [])].map(c => <option key={c} value={c}>{colorName(c)}</option>)}
                </TextField>
                <FormControlLabel label={t('Büyük düğme')} sx={{ minHeight: 44 }}
                  control={<Switch disabled={disabled} checked={!!button.wide} onChange={e => update({ wide: e.target.checked || undefined })} />} />
                {choices.onTicket && <FormControlLabel label={t('Satış ekranında da göster')} sx={{ minHeight: 44 }}
                  control={<Switch disabled={disabled} checked={!!button.onTicket} onChange={e => update({ onTicket: e.target.checked || undefined })} />} />}
                <Button component="span" variant="outlined" aria-hidden tabIndex={-1} sx={{ ...payButtonSx(button), pointerEvents: 'none', maxWidth: '100%', overflowWrap: 'anywhere' }}>{button.name.trim() || t('Düğme adı')}</Button>
              </Stack>
              {many(t('Görüneceği kasalar'), t('Boşsa bütün kasalarda görünür.'), button.terminalIds,
                choices.terminals.map(x => ({ id: x.id, name: `${x.branchName} · ${x.name}` })), terminalIds => update({ terminalIds }))}
              {many(t('Görüneceği roller'), t('Boşsa herkes görür. Hesap sahibi her zaman görür.'), button.roleIds, choices.roles, roleIds => update({ roleIds }))}
            </>}
          </Stack>
        </Paper>;
      })}
      <Button disabled={disabled || buttons.length >= 12} onClick={() => onChange([...buttons, { name: '', steps: [{ type: 'PAY', paymentMethodId: '' }] }])}>
        {t('Ödeme düğmesi ekle')}
      </Button>
    </>}
  </Stack>;
}
