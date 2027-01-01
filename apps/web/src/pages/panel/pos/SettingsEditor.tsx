/**
 * Satış ekranı ayar düzenleyicisi (POS-3): işletme geneli, terminal profili
 * ve tek terminal aynı bileşeni kullanır. Katman yalnız değiştirilen
 * anahtarları tutar; değiştirilmeyen ayarın yanında üstteki değer yazar
 * ("İşletmeden: Açık") ve tek düğmeyle üste bırakılır.
 */
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import { decimal, kurus } from '../../pos/drawer/types';
import { applyProfile, profiles } from '../../../lib/registerProfiles';
import { Box, Button, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material';
import { POS6_PATHS } from '../../pos/pos6Routes';
import { Fragment, useId, useState } from 'react';

import { StatusBadge } from '../../../components/ui';
import type { usePosFloorPlan } from '../../../lib/posPanel';
import { useDs } from '../../../design/ds';
import { AFTER_ORDER_LABEL, AFTER_PAYMENT_LABEL, AUTO_LOCK_CHOICES, autoLockText, BOARDING_PASS_LABEL, DEFAULT_PAYMENT_AMOUNT_LABEL, isBusinessChoiceKey, LAYOUT_LABEL, MOBILE_TIP_KEYS, MOBILE_TIP_KIND_LABEL, TOP_UP_KEYS, type PosSettingsValues, SETTING_META, type SettingKey, START_PAGE_LABEL } from '../../../lib/posFloor';
import { COLOR_BASE_LABEL, PRINT_LINKS, STALE_CHOICES, staleText } from '../../../lib/posFloor';
import { canSell, POS_LANGUAGES, type TerminalRole } from '../../../lib/posFloor';
import { languageNames } from '../../pos/terminalLanguage';
import { ColorRulesEditor, ColorSwatch } from './ColorRulesEditor';
import { dropKey, type Layer, mobileTipValues, parseTipPresets, setKey, valueText, withValidChoices } from './settingsLayers';
import { t as translate, tx } from '../../../i18n';

/** Üst katman: işletme ayarında varsayılan, profilde işletme, terminalde profil (ya da profilsizse işletme). */
export type ParentLayer = 'default' | 'business' | 'profile';

const PARENT_TEXT: Record<ParentLayer, { from: string; reset: string }> = {
  default: { from: tx('Varsayılan'), reset: tx('Sıfırla') },
  business: { from: tx('İşletmeden'), reset: tx('İşletmeye bırak') },
  profile: { from: tx('Profilden'), reset: tx('Profile bırak') },
};

const GROUPS = [tx('Akış'), tx('Masa'), tx('Cihaz'), tx('İşlemler'), tx('Ödeme')] as const;

function EnumField<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: Record<T, string>; onChange(v: T): void; disabled?: boolean }) {
  return (
    <TextField select size="small" label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)} sx={{ minWidth: 'min(100%, 200px)', maxWidth: '100%' }}>
      {(Object.keys(options) as T[]).map((k) => (
        <MenuItem key={k} value={k}>
          {translate(options[k])}
        </MenuItem>
      ))}
    </TextField>
  );
}

// Geçersiz metin son geçerli yüzdelerin kaydedilmesine yol açmamalı.
export function useTipDraft() {
  const [text, setText] = useState<string>();
  const parsed = text === undefined ? undefined : parseTipPresets(text);
  return { text, setText, problem: typeof parsed === 'string' ? parsed : null };
}

export function SettingsEditor({
  tips: suppliedTips,
  numberDraft,
  layer,
  inherited,
  parent,
  onChange,
  disabled,
  keys,
  only,
  terminalRole,
  profileRole,
  terminalPlan: plan,
}: {
  /** Bu katmanın değiştirdiği anahtarlar. */
  layer: Layer;
  numberDraft?: { invalid?: string; setInvalid(text?: string): void };
  tips?: ReturnType<typeof useTipDraft>;
  /** Üst katmanların birleşik değeri (bu katman yokken geçerli olan). */
  inherited: PosSettingsValues;
  parent: ParentLayer;
  onChange(layer: Layer): void;
  disabled?: boolean;
  /** Sunucunun bildiği anahtarlar (eski sunucuda olmayan ayar gösterilmez). */
  keys?: readonly SettingKey[];
  /** Yalnız bu ayarlar; arama, işletme tipi ve yazdırma bağlantıları çıkmaz. */
  only?: readonly SettingKey[];
  terminalRole?: TerminalRole;
  profileRole?: TerminalRole;
  terminalPlan?: Pick<ReturnType<typeof usePosFloorPlan>, 'data' | 'isPending' | 'error'>;
}) {
  const ds = useDs();
  const numberHint = useId();
  const localTips = useTipDraft();
  const tips = suppliedTips ?? localTips;
  const known = keys ? new Set(keys) : null;
  const text = PARENT_TEXT[parent];
  const [selected, setSelected] = useState('');
  const preset = profiles.find(p => p.id === selected);
  const [query, search] = useState('');
  const [onlyOwn, toggleOwn] = useState(false);
  const match = (s: string) => s.toLocaleLowerCase('tr').includes(query.trim().toLocaleLowerCase('tr'));
  const value = <K extends SettingKey>(k: K): PosSettingsValues[K] => (k in layer ? (layer[k] as PosSettingsValues[K]) : inherited[k]);
  const allowed = layer.areaIds ?? inherited.areaIds ?? [];
  const active = plan?.data?.areas.filter(a => !a.archived) ?? [];
  const restricted = active.filter(a => allowed.includes(a.id));
  const areas = restricted.length ? restricted : active;
  const areaName = (id: string) => id ? areas.find(a => a.id === id)?.name ?? translate('Bölüm kullanılamıyor') : translate('Son bakılan bölüm');
  const supports = (key: SettingKey) => {
    if (key === 'kdsShowWaiter' || key === 'kdsShowChannel' || key === 'kdsShowStation') {
      return known?.has(key) && (parent === 'default' || (terminalRole ?? profileRole) === 'KDS');
    }
    if (key === 'guestMix' || key === 'boardingPass') return known?.has(key);
    if (key === 'startAreaId') return !!plan && known?.has(key);
    if (key === 'ticketNumberStart') return parent === 'default' && !!numberDraft && known?.has(key);
    if (key === 'orderTypes' || key === 'orderTypeRequired') {
      return parent === 'default' && known?.has('orderTypes') && known.has('orderTypeRequired');
    }
    if (key === 'areaIds') return !!plan && known?.has(key);
    return key === 'openingPresets' || isBusinessChoiceKey(key) ? known?.has(key) : !known || known.has(key);
  };
  const visible = SETTING_META.filter(m => supports(m.key) && (!only || only.includes(m.key)) &&
    (m.key !== 'marketplaceWatch' || (terminalRole && canSell(terminalRole))) &&
    (parent === 'default' || !['mobileTips', ...MOBILE_TIP_KEYS, ...TOP_UP_KEYS, 'breakQr', 'averageExcludesAccountAndTreat', 'staleNotice'].includes(m.key)) &&
    (m.key !== 'mobileTipAmounts' || value('mobileTipKind') === 'AMOUNT') &&
    ((m.key === 'ticketNumberStart' && numberDraft?.invalid !== undefined) || (m.key === 'tipPresets' && tips.problem) || ((!onlyOwn || m.key in layer) && match([m.group, m.label, m.hint].join(' ')))));
  const printRows = PRINT_LINKS.filter(m => !only && !onlyOwn && match([m.group, m.label, m.hint].join(' ')));

  const set = <K extends SettingKey>(k: K, v: PosSettingsValues[K]) => onChange(withValidChoices(setKey(layer, k, v, inherited), inherited));

  const control = (k: SettingKey, label: string) => {
    switch (k) {
      case 'selfServiceTable':
        return <TextField size="small" label={label} value={value(k)} disabled={disabled} onChange={e => set(k, e.target.value)} />;
      case 'areaIds': {
        if (!plan || plan.isPending) return null;
        if (plan.error || !active.length) return <Typography>{translate('Bölüm kullanılamıyor')}</Typography>;
        const ids = restricted.map(a => a.id);
        return <Stack role="group" aria-label={label} direction="row" flexWrap="wrap" gap={1} sx={{ maxHeight: 224, overflowY: 'auto', p: 0.5 }}>
          <Button startIcon={!ids.length ? <CheckRoundedIcon /> : undefined} aria-pressed={!ids.length} variant={ids.length ? 'outlined' : 'contained'}
            sx={{ minHeight: 44 }} disabled={disabled} onClick={() => set(k, [])}>{translate('Tüm bölümler')}</Button>
          {active.map(a => {
            const selected = ids.includes(a.id);
            return <Button key={a.id} startIcon={selected ? <CheckRoundedIcon /> : undefined} aria-pressed={selected} variant={selected ? 'contained' : 'outlined'}
              sx={{ minHeight: 44, maxWidth: '100%', overflowWrap: 'anywhere', ...(selected && { '&.Mui-disabled': { color: 'primary.contrastText', bgcolor: 'primary.main' } }) }}
              disabled={disabled || (selected ? ids.length === 1 : ids.length >= 50)}
              onClick={() => set(k, selected ? ids.filter(id => id !== a.id) : [...ids, a.id])}>{a.name}</Button>;
          })}
        </Stack>;
      }
      case 'languages': {
        const active = value(k);
        return <Stack>
          <TextField select label={translate('Varsayılan dil')} size="small" disabled={disabled} value={active[0]} onChange={e => {
            const first = active.find(code => code === e.target.value);
            if (first) set(k, [first, ...active.filter(code => code !== first)]);
          }}>
            {active.map(code => <MenuItem key={code} value={code}>{languageNames[code]}</MenuItem>)}
          </TextField>
          <Box>{POS_LANGUAGES.map(code => <FormControlLabel key={code} label={languageNames[code]}
            control={<Switch checked={active.includes(code)} disabled={disabled || active[0] === code}
              onChange={(_, checked) => set(k, checked ? [...active, code] : active.filter(c => c !== code))} />} />)}</Box>
        </Stack>;
      }
      case 'orderTypes': {
        const names = value(k) ?? [];
        const update = (next: string[]) => {
          if (next.length) set(k, next);
          else onChange(dropKey(layer, k));
        };
        return <Stack spacing={1.5}>
          {names.map((name, i) => (
            <Stack key={i} direction="row" alignItems="center" spacing={1}>
              <TextField fullWidth size="small" disabled={disabled} label={translate('Sipariş türü {no}', { no: i + 1 })}
                value={name} onChange={e => update(names.map((n, j) => i === j ? e.target.value : n))} />
              <Button disabled={disabled} aria-label={translate('Sipariş türü {no} kaldır', { no: i + 1 })}
                onClick={() => update(names.filter((_, j) => i !== j))}>{translate('Kaldır')}</Button>
            </Stack>
          ))}
          <Button disabled={disabled || names.length >= 12} onClick={() => update([...names, ''])}>{translate('Sipariş türü ekle')}</Button>
        </Stack>;
      }
      case 'orderTypeRequired':
        return <FormControlLabel label={label} control={<Switch checked={!!value(k)}
          disabled={disabled || (!value(k) && !value('orderTypes')?.length)} onChange={(_, checked) => set(k, checked)} />} />;
      case 'ticketNumberStart':
        return <TextField size="small" label={label} disabled={disabled}
          value={numberDraft?.invalid ?? value(k) ?? 1} error={numberDraft?.invalid !== undefined}
          slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-describedby': numberHint } }}
          onChange={e => {
            const raw = e.target.value;
            const valid = /^[1-9][0-9]{0,6}$/.test(raw);
            numberDraft?.setInvalid(valid ? undefined : raw);
            if (valid) set(k, Number(raw));
          }} />;
      case 'startAreaId': {
        if (!plan) return null;
        const id = value(k) ?? '';
        const missing = !!id && !areas.some(a => a.id === id);
        return <TextField select size="small" label={label} value={id || 'last'} sx={{ minWidth: 210 }}
          disabled={disabled || plan.isPending} error={!!plan.error || missing}
          helperText={plan.error || missing ? translate('Bölüm kullanılamıyor') : undefined}
          onChange={e => set(k, e.target.value === 'last' ? '' : e.target.value)}>
          <MenuItem value="last">{areaName('')}</MenuItem>
          {missing && <MenuItem disabled value={id}>{areaName(id)}</MenuItem>}
          {areas.map(a => <MenuItem key={a.id} value={a.id}>{a.name}</MenuItem>)}
        </TextField>;
      }
      case 'guestMix':
        return <TextField select size="small" label={label} value={value(k) ?? 'OFF'} disabled={disabled}
          sx={{ minWidth: 'min(100%, 200px)', maxWidth: '100%' }}
          onChange={e => set(k, e.target.value as PosSettingsValues['guestMix'])}>
          {(['OFF', 'ADULTS', 'CHILD'] as const).map(mode =>
            <MenuItem key={mode} value={mode}>{valueText(k, mode)}</MenuItem>)}
        </TextField>;
      case 'boardingPass':
        return <EnumField label={label} value={value(k) as PosSettingsValues['boardingPass']} options={BOARDING_PASS_LABEL} disabled={disabled} onChange={(v) => set(k, v)} />;
      case 'startPage':
        return <EnumField label={label} value={value('startPage')} options={START_PAGE_LABEL} disabled={disabled} onChange={(v) => set('startPage', v)} />;
      case 'afterOrder':
        return <EnumField label={label} value={value('afterOrder')} options={AFTER_ORDER_LABEL} disabled={disabled} onChange={(v) => set('afterOrder', v)} />;
      case 'afterPayment':
        return <EnumField label={label} value={value('afterPayment')} options={AFTER_PAYMENT_LABEL} disabled={disabled} onChange={(v) => set('afterPayment', v)} />;
      case 'layout':
        return <EnumField label={label} value={value('layout')} options={LAYOUT_LABEL} disabled={disabled} onChange={(v) => set('layout', v)} />;
      case 'autoLockSec': {
        const cur = value('autoLockSec');
        const choices = (AUTO_LOCK_CHOICES as readonly number[]).includes(cur) ? [...AUTO_LOCK_CHOICES] : [...AUTO_LOCK_CHOICES, cur].sort((a, b) => a - b);
        return (
          <TextField select size="small" label={label} value={String(cur)} disabled={disabled} onChange={(e) => set('autoLockSec', Number(e.target.value))} sx={{ minWidth: 'min(100%, 200px)', maxWidth: '100%' }}>
            {choices.map((s) => (
              <MenuItem key={s} value={String(s)}>
                {autoLockText(s)}
              </MenuItem>
            ))}
          </TextField>
        );
      }
      case 'staleMinutes': {
        const cur = value('staleMinutes');
        const choices = (STALE_CHOICES as readonly number[]).includes(cur) ? [...STALE_CHOICES] : [...STALE_CHOICES, cur].sort((a, b) => a - b);
        return (
          <TextField select size="small" label={translate('Eşik')} value={String(cur)} disabled={disabled} onChange={(e) => set('staleMinutes', Number(e.target.value))} sx={{ minWidth: 'min(100%, 200px)', maxWidth: '100%' }}>
            {choices.map((m) => (
              <MenuItem key={m} value={String(m)}>
                {staleText(m)}
              </MenuItem>
            ))}
          </TextField>
        );
      }
      case 'colorBase':
        return <EnumField label={translate('Sayım tabanı')} value={value('colorBase')} options={COLOR_BASE_LABEL} disabled={disabled} onChange={(v) => set('colorBase', v)} />;
      case 'colorRules':
        return <ColorRulesEditor value={value('colorRules')} disabled={disabled} onChange={(v) => set('colorRules', v)} />;
      case 'defaultPaymentAmount':
        return <EnumField label={label} value={value('defaultPaymentAmount')} options={DEFAULT_PAYMENT_AMOUNT_LABEL} disabled={disabled} onChange={(v) => set('defaultPaymentAmount', v)} />;
      case 'openingPresets':
        return <AmountList label={label} value={value(k) ?? []} count={6} max={2_000_000_000} problem={translate('Açılış kasası geçerli bir tutar olmalı.')} disabled={disabled} onChange={amounts => set(k, amounts)} />;
      case 'mobileTipKind':
        return <EnumField label={label} value={value(k)} options={MOBILE_TIP_KIND_LABEL} disabled={disabled} onChange={(v) => set(k, v)} />;
      case 'mobileTipAmounts':
        return <AmountList label={label} value={value(k)} count={5} min={1} max={1_000_000} problem={translate('Bahşiş tutarı 0,01 ile 10.000 arasında olmalı.')} disabled={disabled} onChange={amounts => set(k, amounts)} />;
      case 'topUpAmounts':
        return <AmountList label={label} value={value(k) ?? []} count={6} min={1} max={1_000_000_000} problem={translate('Yükleme tutarı 0,01 ile 10.000.000 arasında olmalı.')} disabled={disabled} onChange={amounts => set(k, amounts)} />;
      case 'mobileTipDefault':
      case 'topUpDefault': {
        const topUp = k === 'topUpDefault';
        const options = topUp ? value('topUpAmounts') : mobileTipValues({ ...inherited, ...layer });
        return (
          <TextField select size="small" label={label} value={value(k) ?? ''} disabled={disabled} onChange={(e) => set(k, e.target.value === '' ? null : Number(e.target.value))} slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }} sx={{ minWidth: 'min(100%, 200px)', maxWidth: '100%' }}>
            <MenuItem value="">{translate('Seçimsiz')}</MenuItem>
            {options.map((v) => <MenuItem key={v} value={v}>{topUp || value('mobileTipKind') === 'AMOUNT' ? decimal(v) : `%${v}`}</MenuItem>)}
          </TextField>
        );
      }
      case 'tipPresets':
        return <TipPresetsField tips={tips} label={label} value={value('tipPresets') ?? []} disabled={disabled} onChange={(v) => set('tipPresets', v)} />;
      default: {
        const bk = k as Exclude<SettingKey, 'startPage' | 'afterOrder' | 'afterPayment' | 'layout' | 'autoLockSec' | 'colorRules' | 'colorBase' | 'staleMinutes' | 'defaultPaymentAmount' | 'tipPresets' | 'openingPresets' | (typeof MOBILE_TIP_KEYS | typeof TOP_UP_KEYS)[number]>;
        return <FormControlLabel control={<Switch checked={!!value(bk)} disabled={disabled} onChange={(e) => set(bk, e.target.checked)} />} label={label} sx={{ mr: 0 }} />;
      }
    }
  };

  return (
    <Stack spacing={3} sx={{ overflowWrap: 'anywhere', '& .MuiTextField-root': { maxWidth: '100%' }, '& button': { minHeight: 44 } }}>
      {!only && <><Stack spacing={1} sx={{ p: 2, borderRadius: '12px', border: 1, borderColor: 'divider' }}>
        <Typography fontWeight={700}>{translate('İşletme tipi')}</Typography>
        <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
          {profiles.map(p => <Button key={p.id} disabled={disabled} aria-pressed={selected === p.id}
            variant={selected === p.id ? 'contained' : 'outlined'} onClick={() => setSelected(p.id)}>{p.name}</Button>)}
        </Stack>
        <Typography variant="body2" color="text.secondary">{preset?.description ?? translate('Bir başlangıç seçin veya aşağıdaki ayarları tek tek düzenleyin.')}</Typography>
        {preset && <Button disabled={disabled} sx={{ alignSelf: 'flex-start' }} onClick={() => {
          onChange(applyProfile(preset, layer, keys)); setSelected(''); search(''); toggleOwn(true);
        }}>{translate('Taslağa uygula')}</Button>}
      </Stack>
      <Stack direction="row" flexWrap="wrap" useFlexGap alignItems="center" spacing={1}>
        <TextField size="small" type="search" label={translate('Ayar ara')} value={query} onChange={e => search(e.target.value)} />
        <FormControlLabel control={<Switch checked={onlyOwn} onChange={(_, v) => toggleOwn(v)} />} label={translate('Yalnız bu düzeyde değişenler')} />
        <Typography variant="body2" role="status">{translate('{n} ayar', { n: visible.length + printRows.length })}</Typography>
        {(query || onlyOwn) && <Button onClick={() => { search(''); toggleOwn(false); }}>{translate('Süzgeci temizle')}</Button>}
      </Stack></>}
      {GROUPS.map((g) => {
        const rows = visible.filter(m => m.group === g);
        if (!rows.length && !printRows.some(m => m.group === g)) return null;
        return (
          <Box key={g} component="fieldset" sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
            <Typography component="legend" sx={{ fontSize: 15, fontWeight: 600, mb: 1 }}>
              {translate(g)}
            </Typography>
            <Stack divider={<Box sx={{ borderTop: `1px solid ${ds.line}` }} />} sx={{ border: `1px solid ${ds.line}`, borderRadius: 3 }}>
              {rows.map((m) => {
                const origin = m.key === 'marketplaceWatch' ? PARENT_TEXT.default : text;
                const own = m.key in layer;
                const parentValue = inherited[m.key];
                const isBool = typeof parentValue === 'boolean';
                return (
                  <Stack key={m.key} data-setting={m.key} direction={{ xs: 'column', md: ['colorRules', 'languages'].includes(m.key) ? 'column' : 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ md: ['colorRules', 'languages'].includes(m.key) ? 'stretch' : 'center' }} sx={{ px: 2, py: 1.5 }}>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      {!isBool && <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{translate(m.label)}</Typography>}
                      {isBool && control(m.key, translate(m.label))}
                      {m.hint && <Typography id={m.key === 'ticketNumberStart' ? numberHint : undefined}
                        sx={{ fontSize: 12, color: m.key === 'ticketNumberStart' && numberDraft?.invalid !== undefined ? ds.crit : ds.ink3, mt: 0.25 }}>{translate(m.hint)}</Typography>}
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
                        {own ? <StatusBadge status="info" label={translate('Değiştirildi')} /> : null}
                        <Typography sx={{ fontSize: 12, color: ds.ink3, display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.5 }}>
                          {m.key === 'colorRules' && <ColorRulesDots rules={parentValue as PosSettingsValues['colorRules']} />}
                          {!own && parent === 'default' ? translate('Varsayılan') : `${translate(origin.from)}: ${m.key === 'startAreaId' ? areaName(inherited.startAreaId) : valueText(m.key, parentValue)}`}
                        </Typography>
                        {own && (
                          <Button size="small" disabled={disabled} onClick={() => { if (m.key === 'ticketNumberStart') numberDraft?.setInvalid(); if (m.key === 'tipPresets') tips.setText(undefined); onChange(withValidChoices(dropKey(layer, m.key), inherited)); }} aria-label={`${translate(m.label)}: ${translate(origin.reset)}`}>
                            {translate(origin.reset)}
                          </Button>
                        )}
                      </Stack>
                    </Box>
                    {!isBool && <Box sx={{ minWidth: { xs: 0, md: ['colorRules', 'languages'].includes(m.key) ? 0 : 280 }, maxWidth: { xs: '100%', md: ['colorRules', 'languages'].includes(m.key) ? '100%' : '50%' } }}>{control(m.key, translate(m.label))}</Box>}
                  </Stack>
                );
              })}
              {printRows.filter((m) => m.group === g).map((m) => (
                <Stack key={m.key} data-setting-print={m.key} direction={{ xs: 'column', md: 'row' }} spacing={1.5} justifyContent="space-between" alignItems="center" sx={{ px: 2, py: 1.5 }}>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <Typography>{translate(m.label)}</Typography>
                    <Typography sx={{ fontSize: 12, color: ds.ink3, mt: 0.25 }}>
                      {translate(m.hint)}
                    </Typography>
                  </Box>
                  <Button href={POS6_PATHS.printSettings} aria-label={translate('{ayar} · Yazdırma ayarları', { ayar: translate(m.label) })}>{translate('Yazdırma ayarları')}</Button>
                </Stack>
              ))}
            </Stack>
          </Box>
        );
      })}
    </Stack>
  );
}

function ColorRulesDots({ rules }: { rules: PosSettingsValues['colorRules'] }) {
  return (
    <Box component="span" sx={{ display: 'inline-flex', gap: 0.25 }}>
      {rules.map((r, i) => (
        <Fragment key={i}>
          <ColorSwatch color={r.color} size={10} />
        </Fragment>
      ))}
    </Box>
  );
}

/** Açılış kasası ve bahşiş tutarları: tek tek eklenen, sıralı kuruş listesi. */
function AmountList({ label, value, count, min = 0, max, problem, onChange, disabled }: { label: string; value: number[]; count: number; min?: number; max: number; problem: string; onChange(v: number[]): void; disabled?: boolean }) {
  const [text, setText] = useState('');
  const amount = /^\d+([,.]\d{1,2})?$/.test(text) ? kurus(text) : null;
  const invalid = amount === null || amount < min || amount > max;
  const duplicate = amount !== null && value.includes(amount);
  const add = () => {
    if (disabled || invalid || duplicate || value.length >= count) return;
    onChange([...value, amount].sort((a, b) => a - b));
    setText('');
  };
  return <Stack spacing={1} sx={{ maxWidth: '100%' }}>
    <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
      <TextField size="small" label={label} value={text} placeholder="500,00"
        onChange={e => setText(e.target.value.trim())} disabled={disabled || value.length >= count}
        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(); } }}
        error={!!text && (invalid || duplicate)}
        helperText={text && invalid ? problem : duplicate ? translate('Bu tutar listede var.') : `${value.length} / ${count}`}
        slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 11 } }} />
      <Button onClick={add} disabled={disabled || invalid || duplicate || value.length >= count}
        aria-label={label + ' · ' + translate('Ekle')}>{translate('Ekle')}</Button>
    </Stack>
    <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1}>
      {value.map(n => <Button key={n} size="small" variant="outlined" disabled={disabled}
        aria-label={translate('Kaldır') + ' · ' + decimal(n)}
        onClick={() => onChange(value.filter(a => a !== n))}>{decimal(n)} ×</Button>)}
    </Stack>
  </Stack>;
}

/** POS-5: bahşiş yüzdeleri; yazarken denetlenir, geçerliyse katmana yazılır. */
function TipPresetsField({ tips, label, value, onChange, disabled }: { tips: ReturnType<typeof useTipDraft>; label: string; value: number[]; onChange(v: number[]): void; disabled?: boolean }) {
  const { text, setText, problem } = tips;
  return (
    <TextField
      size="small"
      label={label}
      value={text ?? value.join(', ')}
      disabled={disabled}
      onChange={(e) => {
        setText(e.target.value);
        const parsed = parseTipPresets(e.target.value);
        if (Array.isArray(parsed)) onChange(parsed);
      }}
      error={!!problem}
      helperText={problem ?? translate('Virgülle ayırın: 5, 10, 15')}
      sx={{ minWidth: 'min(100%, 200px)', maxWidth: '100%' }}
    />
  );
}
