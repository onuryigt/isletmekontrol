/**
 * Satış ekranı ayar düzenleyicisi (POS-3): işletme geneli, terminal profili
 * ve tek terminal aynı bileşeni kullanır. Katman yalnız değiştirilen
 * anahtarları tutar; değiştirilmeyen ayarın yanında üstteki değer yazar
 * ("İşletmeden: Açık") ve tek düğmeyle üste bırakılır.
 */
import { Box, Button, FormControlLabel, MenuItem, Stack, Switch, TextField, Typography } from '@mui/material';
import { Fragment, useEffect, useState } from 'react';

import { StatusBadge } from '../../../components/ui';
import { useDs } from '../../../design/ds';
import { AFTER_ORDER_LABEL, AFTER_PAYMENT_LABEL, AUTO_LOCK_CHOICES, autoLockText, DEFAULT_PAYMENT_AMOUNT_LABEL, LAYOUT_LABEL, type PosSettingsValues, SETTING_META, type SettingKey, START_PAGE_LABEL } from '../../../lib/posFloor';
import { COLOR_BASE_LABEL, SETTING_SOON, STALE_CHOICES, staleText } from '../../../lib/posFloor';
import { POS_LANGUAGES } from '../../../lib/posFloor';
import { languageNames } from '../../pos/terminalLanguage';
import { ColorRulesEditor, ColorSwatch } from './ColorRulesEditor';
import { dropKey, type Layer, parseTipPresets, setKey, valueText } from './settingsLayers';

/** Üst katman: işletme ayarında varsayılan, profilde işletme, terminalde profil (ya da profilsizse işletme). */
export type ParentLayer = 'default' | 'business' | 'profile';

const PARENT_TEXT: Record<ParentLayer, { from: string; reset: string }> = {
  default: { from: 'Varsayılan', reset: 'Sıfırla' },
  business: { from: 'İşletmeden', reset: 'İşletmeye bırak' },
  profile: { from: 'Profilden', reset: 'Profile bırak' },
};

const GROUPS = ['Akış', 'Masa', 'Cihaz', 'İşlemler', 'Ödeme'] as const;

function EnumField<T extends string>({ label, value, options, onChange, disabled }: { label: string; value: T; options: Record<T, string>; onChange(v: T): void; disabled?: boolean }) {
  return (
    <TextField select size="small" label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value as T)} sx={{ minWidth: 200 }}>
      {(Object.keys(options) as T[]).map((k) => (
        <MenuItem key={k} value={k}>
          {options[k]}
        </MenuItem>
      ))}
    </TextField>
  );
}

export function SettingsEditor({
  layer,
  inherited,
  parent,
  onChange,
  disabled,
  keys,
}: {
  /** Bu katmanın değiştirdiği anahtarlar. */
  layer: Layer;
  /** Üst katmanların birleşik değeri (bu katman yokken geçerli olan). */
  inherited: PosSettingsValues;
  parent: ParentLayer;
  onChange(layer: Layer): void;
  disabled?: boolean;
  /** Sunucunun bildiği anahtarlar (eski sunucuda olmayan ayar gösterilmez). */
  keys?: readonly SettingKey[];
}) {
  const ds = useDs();
  const text = PARENT_TEXT[parent];
  const known = keys ? new Set(keys) : null;
  const value = <K extends SettingKey>(k: K): PosSettingsValues[K] => (k in layer ? (layer[k] as PosSettingsValues[K]) : inherited[k]);
  const set = <K extends SettingKey>(k: K, v: PosSettingsValues[K]) => onChange(setKey(layer, k, v, inherited));

  const control = (k: SettingKey, label: string) => {
    switch (k) {
      case 'selfServiceTable':
        return <TextField size="small" label={label} value={value(k)} disabled={disabled} onChange={e => set(k, e.target.value)} />;
      case 'languages': {
        const active = value(k);
        return <Stack>
          <TextField select label="Varsayılan dil" size="small" disabled={disabled} value={active[0]} onChange={e => {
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
          <TextField select size="small" label={label} value={String(cur)} disabled={disabled} onChange={(e) => set('autoLockSec', Number(e.target.value))} sx={{ minWidth: 200 }}>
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
          <TextField select size="small" label="Eşik" value={String(cur)} disabled={disabled} onChange={(e) => set('staleMinutes', Number(e.target.value))} sx={{ minWidth: 200 }}>
            {choices.map((m) => (
              <MenuItem key={m} value={String(m)}>
                {staleText(m)}
              </MenuItem>
            ))}
          </TextField>
        );
      }
      case 'colorBase':
        return <EnumField label="Sayım tabanı" value={value('colorBase')} options={COLOR_BASE_LABEL} disabled={disabled} onChange={(v) => set('colorBase', v)} />;
      case 'colorRules':
        return <ColorRulesEditor value={value('colorRules')} disabled={disabled} onChange={(v) => set('colorRules', v)} />;
      case 'defaultPaymentAmount':
        return <EnumField label={label} value={value('defaultPaymentAmount')} options={DEFAULT_PAYMENT_AMOUNT_LABEL} disabled={disabled} onChange={(v) => set('defaultPaymentAmount', v)} />;
      case 'tipPresets':
        return <TipPresetsField label={label} value={value('tipPresets') ?? []} disabled={disabled} onChange={(v) => set('tipPresets', v)} />;
      default: {
        const bk = k as Exclude<SettingKey, 'startPage' | 'afterOrder' | 'afterPayment' | 'layout' | 'autoLockSec' | 'colorRules' | 'colorBase' | 'staleMinutes' | 'defaultPaymentAmount' | 'tipPresets'>;
        return <FormControlLabel control={<Switch checked={!!value(bk)} disabled={disabled} onChange={(e) => set(bk, e.target.checked)} />} label={label} sx={{ mr: 0 }} />;
      }
    }
  };

  return (
    <Stack spacing={3}>
      {GROUPS.map((g) => {
        const rows = SETTING_META.filter((m) => m.group === g && (!known || known.has(m.key)));
        if (!rows.length) return null;
        return (
          <Box key={g} component="fieldset" sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
            <Typography component="legend" sx={{ fontSize: 15, fontWeight: 600, mb: 1 }}>
              {g}
            </Typography>
            <Stack divider={<Box sx={{ borderTop: `1px solid ${ds.line}` }} />} sx={{ border: `1px solid ${ds.line}`, borderRadius: 3 }}>
              {rows.map((m) => {
                const own = m.key in layer;
                const parentValue = inherited[m.key];
                const isBool = typeof parentValue === 'boolean';
                return (
                  <Stack key={m.key} data-setting={m.key} direction={{ xs: 'column', md: m.key === 'colorRules' ? 'column' : 'row' }} spacing={1.5} justifyContent="space-between" alignItems={{ md: m.key === 'colorRules' ? 'stretch' : 'center' }} sx={{ px: 2, py: 1.5 }}>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                      {!isBool && <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{m.label}</Typography>}
                      {isBool && control(m.key, m.label)}
                      {m.hint && <Typography sx={{ fontSize: 12, color: ds.ink3, mt: 0.25 }}>{m.hint}</Typography>}
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap sx={{ mt: 0.75 }}>
                        {own ? <StatusBadge status="info" label="Değiştirildi" /> : null}
                        <Typography sx={{ fontSize: 12, color: ds.ink3, display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                          {m.key === 'colorRules' && <ColorRulesDots rules={parentValue as PosSettingsValues['colorRules']} />}
                          {own ? `${text.from}: ${valueText(m.key, parentValue)}` : parent === 'default' ? 'Varsayılan' : `${text.from}: ${valueText(m.key, parentValue)}`}
                        </Typography>
                        {own && (
                          <Button size="small" disabled={disabled} onClick={() => onChange(dropKey(layer, m.key))} aria-label={`${m.label}: ${text.reset}`}>
                            {text.reset}
                          </Button>
                        )}
                      </Stack>
                    </Box>
                    {!isBool && <Box sx={{ flexShrink: 0 }}>{control(m.key, m.label)}</Box>}
                  </Stack>
                );
              })}
              {SETTING_SOON.filter((m) => m.group === g).map((m) => (
                <Stack key={m.key} data-setting-soon={m.key} direction="row" spacing={1.5} justifyContent="space-between" alignItems="center" sx={{ px: 2, py: 1.5 }}>
                  <Box sx={{ minWidth: 0, flex: 1 }}>
                    <FormControlLabel control={<Switch checked={false} disabled inputProps={{ 'aria-describedby': `soon-${m.key}` }} />} label={m.label} sx={{ mr: 0 }} />
                    <Typography id={`soon-${m.key}`} sx={{ fontSize: 12, color: ds.ink3, mt: 0.25 }}>
                      {m.hint}
                    </Typography>
                  </Box>
                  <StatusBadge status="info" label={`Yakında · ${m.stage}`} />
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

/** POS-5: bahşiş yüzdeleri; yazarken denetlenir, geçerliyse katmana yazılır. */
function TipPresetsField({ label, value, onChange, disabled }: { label: string; value: number[]; onChange(v: number[]): void; disabled?: boolean }) {
  const joined = value.join(', ');
  const [text, setText] = useState(joined);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    setText((t) => {
      const parsed = parseTipPresets(t);
      return Array.isArray(parsed) && parsed.join(', ') === joined ? t : joined;
    });
  }, [joined]);
  return (
    <TextField
      size="small"
      label={label}
      value={text}
      disabled={disabled}
      onChange={(e) => {
        setText(e.target.value);
        const parsed = parseTipPresets(e.target.value);
        if (typeof parsed === 'string') setProblem(parsed);
        else {
          setProblem(null);
          onChange(parsed);
        }
      }}
      error={!!problem}
      helperText={problem ?? 'Virgülle ayırın: 5, 10, 15'}
      sx={{ minWidth: 200 }}
    />
  );
}
