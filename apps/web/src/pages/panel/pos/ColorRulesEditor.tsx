/**
 * Renk zamanlayıcısı düzenleyicisi (POS-3): "masa açıldıktan şu dakika sonra
 * kart şu renk" satırları ve 0/30/60/120 dk önizlemesi. İşletme ayarında ve
 * bölüm ayarında aynı bileşen kullanılır.
 */
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { Box, Button, IconButton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { type ChangeEvent, useEffect, useId, useState } from 'react';

import { useDs } from '../../../design/ds';
import { type ColorRule, colorFor } from '../../../lib/posFloor';
import { colorName, colorRulesProblem, RULE_COLORS } from './settingsLayers';
import { t as translate } from '../../../i18n';

const PREVIEW_MINUTES = [0, 30, 60, 120];

export function ColorSwatch({ color, size = 14 }: { color: string | null; size?: number }) {
  const ds = useDs();
  return <Box component="span" aria-hidden sx={{ display: 'inline-block', flexShrink: 0, width: size, height: size, borderRadius: 1, bgcolor: color ?? ds.surface, border: `1px solid ${color ?? ds.line2}` }} />;
}

/** Önizleme: 0/30/60/120. dakikada kart hangi renkte. */
export function RulesPreview({ rules }: { rules: readonly ColorRule[] }) {
  const ds = useDs();
  return (
    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap aria-label={translate('Renk önizlemesi')} role="list">
      {PREVIEW_MINUTES.map((m) => {
        const c = colorFor(m, rules);
        return (
          <Stack key={m} role="listitem" direction="row" spacing={0.75} alignItems="center" sx={{ px: 1, py: 0.5, border: `1px solid ${ds.line}`, borderRadius: 2, bgcolor: ds.surface2 }}>
            <ColorSwatch color={c} />
            <Typography sx={{ fontSize: 12, color: ds.ink2, fontVariantNumeric: 'tabular-nums' }}>
              {translate('{dakika} dk: {renk}', { dakika: m, renk: c ? translate(colorName(c)) : translate('renksiz') })}
            </Typography>
          </Stack>
        );
      })}
    </Stack>
  );
}

function SwatchPicker({ value, onChange, label }: { value: string; onChange(c: string): void; label: string }) {
  const ds = useDs();
  const current = value.toUpperCase();
  const options = RULE_COLORS.includes(current) ? RULE_COLORS : [...RULE_COLORS, current];
  const move = (dir: number) => {
    const i = options.indexOf(current);
    onChange(options[(Math.max(0, i) + dir + options.length) % options.length]);
  };
  return (
    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap alignItems="flex-start">
    <Stack
      direction="row"
      spacing={0.5}
      flexWrap="wrap"
      useFlexGap
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          e.preventDefault();
          move(1);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault();
          move(-1);
        }
      }}
    >
      {options.map((c) => {
        const selected = c === current;
        return (
          <Tooltip key={c} title={translate(colorName(c))}>
            <Box
              component="button"
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={translate(colorName(c))}
              tabIndex={selected ? 0 : -1}
              onClick={() => onChange(c)}
              sx={{
                width: 32,
                height: 32,
                p: 0,
                borderRadius: 2,
                cursor: 'pointer',
                bgcolor: c,
                color: 'common.white',
                border: `2px solid ${selected ? ds.ink : 'transparent'}`,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                '&:focus-visible': { outline: `2px solid ${ds.accent}`, outlineOffset: 2 },
              }}
            >
              {selected && <CheckIcon sx={{ fontSize: 18 }} />}
            </Box>
          </Tooltip>
        );
      })}
    </Stack>
    <CustomColor value={current} onChange={onChange} label={label} />
    </Stack>
  );
}

/** #RRGGBB (başında # olmasa da) ise büyük harfle döner; değilse null. */
export function parseHex(text: string): string | null {
  const t = text.trim();
  const m = /^#?([0-9A-Fa-f]{6})$/.exec(t);
  return m ? `#${m[1].toUpperCase()}` : null;
}

/** D3-3: hazır renkler dışında özel renk: renk seçici ve #RRGGBB alanı (geçersiz yazı reddedilir). */
function CustomColor({ value, onChange, label }: { value: string; onChange(c: string): void; label: string }) {
  const ds = useDs();
  const errId = useId();
  const [text, setText] = useState(value);
  const [bad, setBad] = useState(false);
  useEffect(() => {
    setText(value);
    setBad(false);
  }, [value]);
  const commit = () => {
    const hex = parseHex(text);
    if (!hex) {
      setBad(true);
      return;
    }
    setBad(false);
    if (hex !== value) onChange(hex);
    else setText(hex);
  };
  return (
    <Stack direction="row" spacing={0.75} alignItems="flex-start">
      <Box
        component="input"
        type="color"
        value={(parseHex(value) ?? RULE_COLORS[0]).toLowerCase()}
        onChange={(e: ChangeEvent<HTMLInputElement>) => onChange(e.target.value.toUpperCase())}
        aria-label={translate('{etiket}: özel renk seç', { etiket: label })}
        title={translate('Özel renk')}
        sx={{ width: 44, height: 40, p: 0.25, border: `1px solid ${ds.line2}`, borderRadius: 2, bgcolor: ds.surface, cursor: 'pointer' }}
      />
      <TextField
        size="small"
        value={text}
        error={bad}
        helperText={bad ? translate('#RRGGBB biçiminde yazın') : ' '}
        onChange={(e) => {
          setText(e.target.value.slice(0, 7));
          if (bad) setBad(false);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          }
        }}
        slotProps={{ htmlInput: { 'aria-label': translate('{etiket}: renk kodu (#RRGGBB)', { etiket: label }), 'aria-invalid': bad || undefined, 'aria-describedby': bad ? errId : undefined, spellCheck: false, autoCapitalize: 'characters' }, formHelperText: { id: errId } }}
        sx={{ width: 120, '& input': { fontFamily: 'ui-monospace, monospace', textTransform: 'uppercase' } }}
      />
    </Stack>
  );
}

export function ColorRulesEditor({ value, onChange, disabled }: { value: ColorRule[]; onChange(v: ColorRule[]): void; disabled?: boolean }) {
  const ds = useDs();
  const problemId = useId();
  const problem = colorRulesProblem(value);
  const set = (i: number, patch: Partial<ColorRule>) => onChange(value.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = () => {
    const last = value.reduce((m, r) => Math.max(m, r.minutes), 0);
    const used = new Set(value.map((r) => r.color.toUpperCase()));
    onChange([...value, { minutes: Math.min(1440, value.length ? last + 30 : 30), color: RULE_COLORS.find((c) => !used.has(c)) ?? RULE_COLORS[0] }]);
  };
  return (
    <Stack spacing={1.5}>
      {value.length === 0 && <Typography sx={{ fontSize: 13, color: ds.ink2 }}>{translate('Kural yok: masa kartı süreye göre renk değiştirmez.')}</Typography>}
      {value.map((r, i) => (
        <Stack key={i} direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ p: 1.25, border: `1px solid ${ds.line}`, borderRadius: 2 }}>
          <TextField
            size="small"
            label={translate('{sira}. kural: dakika', { sira: i + 1 })}
            value={String(r.minutes)}
            disabled={disabled}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
              set(i, { minutes: digits ? Number(digits) : 0 });
            }}
            slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-describedby': problem ? problemId : undefined } }}
            helperText={translate('Geçen süre (dk)')}
            sx={{ width: { sm: 150 } }}
          />
          <Box sx={{ flex: 1 }}>
            <SwatchPicker value={r.color} onChange={(c) => set(i, { color: c })} label={translate('{sira}. kural: renk', { sira: i + 1 })} />
          </Box>
          <Tooltip title={translate('Kuralı sil')}>
            <span>
              <IconButton aria-label={translate('{sira}. kuralı sil', { sira: i + 1 })} disabled={disabled} onClick={() => onChange(value.filter((_, j) => j !== i))}>
                <DeleteOutlineIcon />
              </IconButton>
            </span>
          </Tooltip>
        </Stack>
      ))}
      {problem && (
        <Typography id={problemId} role="alert" sx={{ fontSize: 13, color: ds.crit }}>
          {problem}
        </Typography>
      )}
      <Box>
        <Button size="small" startIcon={<AddIcon />} onClick={add} disabled={disabled || value.length >= 10}>
          {translate('Kural ekle')}
        </Button>
      </Box>
      <RulesPreview rules={value} />
    </Stack>
  );
}
