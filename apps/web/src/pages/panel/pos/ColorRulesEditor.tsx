/**
 * Renk zamanlayıcısı düzenleyicisi (POS-3): "masa açıldıktan şu dakika sonra
 * kart şu renk" satırları ve 0/30/60/120 dk önizlemesi. İşletme ayarında ve
 * bölüm ayarında aynı bileşen kullanılır.
 */
import AddIcon from '@mui/icons-material/Add';
import CheckIcon from '@mui/icons-material/Check';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { Box, Button, IconButton, Stack, TextField, Tooltip, Typography } from '@mui/material';
import { useId } from 'react';

import { useDs } from '../../../design/ds';
import { type ColorRule, colorFor } from '../../../lib/posFloor';
import { colorName, colorRulesProblem, RULE_COLORS } from './settingsLayers';

const PREVIEW_MINUTES = [0, 30, 60, 120];

export function ColorSwatch({ color, size = 14 }: { color: string | null; size?: number }) {
  const ds = useDs();
  return <Box component="span" aria-hidden sx={{ display: 'inline-block', flexShrink: 0, width: size, height: size, borderRadius: 1, bgcolor: color ?? ds.surface, border: `1px solid ${color ?? ds.line2}` }} />;
}

/** Önizleme: 0/30/60/120. dakikada kart hangi renkte. */
export function RulesPreview({ rules }: { rules: readonly ColorRule[] }) {
  const ds = useDs();
  return (
    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap aria-label="Renk önizlemesi" role="list">
      {PREVIEW_MINUTES.map((m) => {
        const c = colorFor(m, rules);
        return (
          <Stack key={m} role="listitem" direction="row" spacing={0.75} alignItems="center" sx={{ px: 1, py: 0.5, border: `1px solid ${ds.line}`, borderRadius: 2, bgcolor: ds.surface2 }}>
            <ColorSwatch color={c} />
            <Typography sx={{ fontSize: 12, color: ds.ink2, fontVariantNumeric: 'tabular-nums' }}>
              {m} dk: {c ? colorName(c) : 'renksiz'}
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
          <Tooltip key={c} title={colorName(c)}>
            <Box
              component="button"
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={colorName(c)}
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
      {value.length === 0 && <Typography sx={{ fontSize: 13, color: ds.ink2 }}>Kural yok: masa kartı süreye göre renk değiştirmez.</Typography>}
      {value.map((r, i) => (
        <Stack key={i} direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ sm: 'center' }} sx={{ p: 1.25, border: `1px solid ${ds.line}`, borderRadius: 2 }}>
          <TextField
            size="small"
            label={`${i + 1}. kural: dakika`}
            value={String(r.minutes)}
            disabled={disabled}
            onChange={(e) => {
              const digits = e.target.value.replace(/\D/g, '').slice(0, 4);
              set(i, { minutes: digits ? Number(digits) : 0 });
            }}
            slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-describedby': problem ? problemId : undefined } }}
            helperText="Açıldıktan sonra (dk)"
            sx={{ width: { sm: 150 } }}
          />
          <Box sx={{ flex: 1 }}>
            <SwatchPicker value={r.color} onChange={(c) => set(i, { color: c })} label={`${i + 1}. kural: renk`} />
          </Box>
          <Tooltip title="Kuralı sil">
            <span>
              <IconButton aria-label={`${i + 1}. kuralı sil`} disabled={disabled} onClick={() => onChange(value.filter((_, j) => j !== i))}>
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
          Kural ekle
        </Button>
      </Box>
      <RulesPreview rules={value} />
    </Stack>
  );
}
