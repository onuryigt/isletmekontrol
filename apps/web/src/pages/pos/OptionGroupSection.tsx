import { useItemCurrency } from './itemCurrency';
import { useLanguage } from './terminalLanguage';
/**
 * Bir seçim grubunun bölümü (seçenek penceresi ve set menü penceresi ortak):
 * başlık, kural rozeti ("Zorunlu · 1 seçin"), seçenek düğmeleri.
 *
 * - Porsiyon: büyük bölmeli satır (radyo).
 * - Tek seçimli grup: radyo gibi büyük çipler; seçim öncekinin yerine geçer.
 * - Çok seçimli grup: aç/kapa çipler; tekrar açıksa −/adet/+.
 */
import CheckIcon from '@mui/icons-material/Check';
import { Box, ButtonBase, Typography } from '@mui/material';
import { forwardRef, useId } from 'react';

import { useDs } from '../../design/ds';
import type { SaleOptionGroup } from '../../lib/pos';
import { type GroupPicks, type GroupState, isSingle } from '../../lib/posOptions';
import { deltaText, Kbd, QtyStepper, useFocusRing } from './ui';

export interface OptionGroupSectionProps {
  group: SaleOptionGroup;
  picks: GroupPicks | undefined;
  state: GroupState;
  onToggle(optionId: string): void;
  onStep(optionId: string, delta: number): void;
  /** Klavyeyle seçilen grup: seçeneklerde 1–9 kısayolu görünür. */
  active?: boolean;
  /** Başlık düzeyi (set menü içinde bileşen seçeneği h4). */
  headingLevel?: 'h3' | 'h4';
  /** Başlığın önüne (ör. "Burger · "). */
  titlePrefix?: string;
  onFocusGroup?(groupId: string): void;
}

export const OptionGroupSection = forwardRef<HTMLElement, OptionGroupSectionProps>(function OptionGroupSection(
  { group, picks, state, onToggle, onStep, active, headingLevel = 'h3', titlePrefix, onFocusGroup },
  ref,
) {
  const { t: tr } = useLanguage();
  const currency = useItemCurrency();
  const ds = useDs();
  const ring = useFocusRing();
  const headingId = useId();
  const badgeId = useId();
  const single = isSingle(group);
  const portion = group.kind === 'PORTION';
  const missing = state.required && !state.satisfied;
  const title = `${titlePrefix ?? ''}${group.name}`;

  return (
    <Box
      component="section"
      ref={ref}
      data-group-id={group.id}
      aria-labelledby={headingId}
      onFocus={() => onFocusGroup?.(group.id)}
      sx={{
        borderRadius: '12px',
        border: `1px solid ${missing ? ds.warn : ds.line}`,
        bgcolor: missing ? ds.warnSoft : ds.surface,
        p: 1.5,
        scrollMarginTop: 16,
        containerType: 'inline-size',
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'baseline', flexWrap: 'wrap', columnGap: 1, rowGap: 0.25, mb: 1 }}>
        <Typography id={headingId} component={headingLevel} sx={{ fontWeight: 700, fontSize: headingLevel === 'h3' ? 17 : 15, m: 0 }}>
          {title}
        </Typography>
        <Box
          id={badgeId}
          component="span"
          sx={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 0.5,
            px: 1,
            py: 0.25,
            borderRadius: '6px',
            fontSize: 12.5,
            fontWeight: 600,
            border: `1px solid ${missing ? ds.warn : 'transparent'}`,
            bgcolor: missing ? ds.surface : state.required ? ds.goodSoft : ds.surface2,
            color: missing ? ds.ink : state.required ? ds.good : ds.ink2,
          }}
        >
          {state.required && state.satisfied && <CheckIcon sx={{ fontSize: 14 }} aria-hidden />}
          {state.badge}
        </Box>
        {state.max !== null && state.max > 1 && (
          <Typography component="span" variant="caption" sx={{ color: ds.ink3, fontVariantNumeric: 'tabular-nums' }}>
            {state.count}/{state.max}
          </Typography>
        )}
      </Box>
      {group.prompt && (
        <Typography variant="body2" sx={{ color: ds.ink2, mt: -0.5, mb: 1 }}>
          {group.prompt}
        </Typography>
      )}
      <Box
        role={single ? 'radiogroup' : 'group'}
        aria-labelledby={headingId}
        aria-describedby={badgeId}
        aria-required={single && state.required ? true : undefined}
        sx={{
          display: 'grid',
          gap: 1,
          gridTemplateColumns: portion
            ? `repeat(${Math.max(1, Math.min(group.options.length, 4))}, minmax(0, 1fr))`
            : 'repeat(auto-fill, minmax(min(150px, 100%), 1fr))',
          // Boy seçici dar bir diyalog veya set menü içinde de açılabilir.
          ...(portion && {
            '@container (max-width: 519px)': {
              gridTemplateColumns: group.options.length > 1 ? 'repeat(2, minmax(0, 1fr))' : '1fr',
            },
            '@container (max-width: 227px)': { gridTemplateColumns: '1fr' },
          }),
        }}
      >
        {group.options.map((o, i) => {
          const qty = picks?.[o.id] ?? 0;
          const on = qty > 0;
          // POS-3: tükendi seçenek seçilemez (seçiliyse kaldırılabilir).
          const soldOut = !!o.soldOut;
          const blocked = !on && ((!single && state.full) || soldOut);
          const repeat = group.allowRepeat && !single;
          const delta = deltaText(o.priceDelta, currency);
          return (
            <Box key={o.id} sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, minWidth: 0 }}>
              <ButtonBase
                role={single ? 'radio' : 'checkbox'}
                aria-checked={on}
                aria-disabled={blocked || undefined}
                aria-label={`${o.name}${soldOut ? `, ${tr('tükendi', 'sold out')}` : ''}${delta ? `, ${delta}` : ''}${repeat && qty > 1 ? `, ${tr('{n} adet', '{n} pcs', { n: qty })}` : ''}`}
                aria-keyshortcuts={active && i < 9 ? String(i + 1) : undefined}
                data-option={o.id}
                onClick={() => (blocked ? undefined : onToggle(o.id))}
                sx={{
                  position: 'relative',
                  flex: 1,
                  minHeight: portion ? 64 : 56,
                  px: 1.5,
                  py: 1,
                  borderRadius: '10px',
                  flexDirection: 'column',
                  alignItems: portion ? 'center' : 'flex-start',
                  justifyContent: 'center',
                  textAlign: portion ? 'center' : 'left',
                  border: `2px solid ${on ? ds.accent : ds.line2}`,
                  bgcolor: on ? ds.accentSoft : ds.surface,
                  color: ds.ink,
                  opacity: blocked ? 0.45 : 1,
                  cursor: blocked ? 'not-allowed' : 'pointer',
                  transition: 'border-color .12s, background-color .12s',
                  ...ring,
                }}
              >
                <Box component="span" sx={{ fontWeight: on ? 700 : 600, fontSize: portion ? 17 : 15, lineHeight: 1.2,
                  maxWidth: '100%', overflowWrap: 'anywhere', pr: active && i < 9 ? 2.5 : 0,
                  '@media (pointer: coarse)': { pr: 0 } }}>
                  {repeat && qty > 1 ? `${qty}× ` : ''}
                  {o.name}
                </Box>
                {soldOut ? (
                  <Box component="span" sx={{ fontSize: 12, fontWeight: 700, color: ds.crit, mt: 0.25 }}>
                    {tr('Tükendi', 'Sold out')}
                  </Box>
                ) : (
                  delta && (
                    <Box component="span" sx={{ fontSize: 13, color: o.priceDelta < 0 ? ds.good : ds.ink2, fontVariantNumeric: 'tabular-nums', mt: 0.25 }}>
                      {delta}
                    </Box>
                  )
                )}
                {active && i < 9 && <Kbd sx={{ position: 'absolute', top: 6, right: 6, '@media (pointer: coarse)': { display: 'none' } }}>{i + 1}</Kbd>}
              </ButtonBase>
              {repeat && on && (
                <Box sx={{ alignSelf: 'flex-start' }}>
                  <QtyStepper
                    label={o.name}
                    value={qty}
                    min={0}
                    max={state.full ? qty : 20}
                    size={44}
                    onChange={(n) => onStep(o.id, n - qty)}
                  />
                </Box>
              )}
            </Box>
          );
        })}
      </Box>
      {missing && state.message && (
        <Typography variant="body2" sx={{ color: ds.ink, fontWeight: 600, mt: 1 }}>
          {state.message}
        </Typography>
      )}
    </Box>
  );
});
