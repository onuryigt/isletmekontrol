/**
 * Ödeme ekranının kalem paneli: kalem bazlı seçim (kısmi adetle) ve kişiye
 * göre bölme. Ödenmiş kalem soluk, üstü çizili ve "Ödendi" rozetiyle durur,
 * seçilemez; "Tümünü seç" yalnız ödenmemişleri seçer. Kişiye göre bölmede
 * kalemler kişilere dokunarak atanır ve sunucuya SET_SPLIT (ITEMS) gider.
 */
import { personLabel, useLanguage } from '../terminalLanguage';
import CheckBoxIcon from '@mui/icons-material/CheckBox';
import CheckBoxOutlineBlankIcon from '@mui/icons-material/CheckBoxOutlineBlank';
import { Box, Button, ButtonBase, Chip, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useCallback, useMemo, useState } from 'react';

import { useDs } from '../../../design/ds';
import { fmtMoney } from '../../../lib/format';
import type { TicketLine, TicketSplit } from '../../../lib/pos';
import { imageSrc } from '../CatalogPane';
import { qtyText } from '../ticketModel';
import { QtyStepper, useFocusRing } from '../ui';
import { lineSelectionAmount, lineUnpaid, type Selection } from './paymentModel';

type ItemsSplit = Extract<TicketSplit, { mode: 'ITEMS' }>;

export function SplitPanel({
  currency,
  lineImage,
  lines,
  selection,
  onToggle,
  onQty,
  onSelectAll,
  onClear,
  split,
  onSaveGroups,
  splitDisabled,
  onPayGroup,
  disabled,
  linesOnly,
}: {
  /** Kişilere dağıtma sunucu ister: kesintide yalnız ürün listesi açılır. */
  linesOnly?: boolean;
  currency?: string;
  lineImage?(id: string): string | null | undefined;
  lines: readonly TicketLine[];
  selection: Selection;
  onToggle(l: TicketLine): void;
  onQty(l: TicketLine, q: number): void;
  onSelectAll(): void;
  onClear(): void;
  split: TicketSplit | null | undefined;
  onSaveGroups(groups: { label: string; lines: { lineId: string; quantity: number }[] }[] | null): void;
  /** Kişinin kalemlerini seçer. */
  onPayGroup(lines: { lineId: string; quantity: number }[], label: string): void;
  splitDisabled?: boolean;
  disabled?: boolean;
}) {
  const ds = useDs();
  const { t } = useLanguage();
  const ring = useFocusRing();
  const [tab, setTab] = useState<'lines' | 'people'>(split?.mode === 'ITEMS' ? 'people' : 'lines');
  // Yalnız kalem listesini kaydır, ödeme penceresinin konumunu değiştirme.
  const revealShares = useCallback((buttons: HTMLDivElement | null) => {
    const list = buttons?.closest('ul');
    if (!buttons || !list) return;
    const bottom = buttons.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom;
    if (bottom > 0) list.scrollTop += Math.ceil(bottom);
  }, []);
  const unpaidCount = lines.filter((l) => !lineUnpaid(l).paid).length;
  const itemsSplit = split?.mode === 'ITEMS' ? (split as ItemsSplit) : null;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <Stack direction="row" alignItems="center" spacing={1} useFlexGap flexWrap="wrap" sx={{
        py: 1, borderBottom: `1px solid ${ds.line}`,
        '& .MuiToggleButtonGroup-root': { bgcolor: ds.surface2, borderRadius: '12px', p: '3px' },
        '& .MuiToggleButtonGroup-root .MuiToggleButton-root': {
          border: 0, borderRadius: '10px', fontWeight: 650, px: { xs: 1, lg: 1.75 }, textTransform: 'none',
          '&.Mui-selected': { color: ds.ink, bgcolor: ds.surface, boxShadow: `0 0 0 1px ${ds.line}` },
        },
      }}>
        {!linesOnly && <ToggleButtonGroup size="small" exclusive value={tab} onChange={(_, v) => { if (v) setTab(v); }} aria-label={t('Kalem paneli', 'Item panel')}>
          <ToggleButton value="lines" sx={{ minHeight: 44, px: 2 }}>
            {t('Kalemler', 'Items')}
          </ToggleButton>
          <ToggleButton disabled={splitDisabled} value="people" sx={{ minHeight: 44, px: 2 }}>
            {t('Kişilere böl', 'Split by person')}
          </ToggleButton>
        </ToggleButtonGroup>}
        <Box sx={{ flex: 1 }} />
        {tab === 'lines' && (
          selection.size ? (
            <Button onClick={onClear} disabled={disabled} sx={{ minHeight: 44 }}>
              {t('Seçimi kaldır', 'Clear selection')}
            </Button>
          ) : (
            <Button onClick={onSelectAll} disabled={disabled || !unpaidCount} sx={{ minHeight: 44 }}>
              {t('Tümünü seç', 'Select all')}
            </Button>
          )
        )}
      </Stack>
      {tab === 'lines' ? (
        <Box component="ul" aria-label={t('Ödenecek kalemler', 'Items to pay')} sx={{ listStyle: 'none', m: 0, p: 0, overflow: 'auto', minHeight: 0 }}>
          {lines.map((l) => {
            const u = lineUnpaid(l);
            const photo = l.menuItemId && lineImage?.(l.menuItemId);
            const q = selection.get(l.id) ?? 0;
            const on = q > 0;
            const paidQ = l.paidQuantity ?? 0;
            const whole = Number.isInteger(u.quantity) && u.quantity > 1;
            return (
              <Box component="li" key={l.id} sx={{ borderBottom: `1px solid ${ds.line}`, bgcolor: on ? ds.accentSoft : 'transparent', opacity: u.paid ? 0.5 : 1 }}>
                <ButtonBase
                  onClick={() => onToggle(l)}
                  disabled={disabled || u.paid}
                  role="checkbox"
                  aria-checked={on}
                  aria-label={`${l.name}, ${u.paid ? t('ödendi', 'paid') : `${t('{n} adet ödenmedi', '{n} unpaid', { n: qtyText(u.quantity) })}, ${fmtMoney(u.net, currency)}`}`}
                  sx={{
                    width: '100%', minHeight: 72, px: 0.5, py: { xs: 1, lg: 1.75 },
                    justifyContent: 'flex-start', textAlign: 'left', gap: { xs: 1, lg: 1.5 },
                    '&:focus-visible': { ...ring['&:focus-visible'], outlineOffset: -3 },
                  }}
                >
                  {on ? <CheckBoxIcon sx={{ color: ds.accent }} /> : <CheckBoxOutlineBlankIcon sx={{ color: u.paid ? ds.ink3 : ds.ink2 }} />}
                  {photo && (
                    <Box component="img" alt="" loading="lazy" key={photo} src={imageSrc(photo)}
                      onError={event => { event.currentTarget.hidden = true; }}
                      sx={{ width: 'clamp(44px, 4.6vw, 72px)', aspectRatio: '1', objectFit: 'cover', borderRadius: '11px' }} />
                  )}
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontSize: { xs: 15, lg: 17 }, fontWeight: 700, textDecoration: u.paid ? 'line-through' : 'none' }} noWrap>
                      {l.name}
                    </Typography>
                    <Typography variant="body2" sx={{ color: ds.ink2 }}>
                      {qtyText(l.quantity)} × {fmtMoney(l.displayUnitPrice ?? l.unitPrice, currency)}
                    </Typography>
                    {paidQ > 0 && !u.paid && (
                      <Typography variant="body2" sx={{ color: ds.ink3 }}>
                        {t('{paid} adet ödendi · {left} kaldı', '{paid} paid · {left} left', { paid: qtyText(paidQ), left: qtyText(u.quantity) })}
                      </Typography>
                    )}
                  </Box>
                  {u.paid ? (
                    <Chip size="small" label={t('Ödendi', 'Paid')} sx={{ bgcolor: ds.goodSoft, color: ds.good, fontWeight: 700 }} />
                  ) : (
                    <Typography sx={{ fontSize: { xs: 15, lg: 17 }, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(on ? lineSelectionAmount(u, q) : u.net, currency)}</Typography>
                  )}
                </ButtonBase>
                {on && !split && l.kind === 'ITEM' && !l.measuredKg && !l.packageGrantId && !l.treat &&
                  l.quantity === 1 && u.quantity === 1 && u.net >= 2 && (selection.size === 1 || q === 0.5) && (
                  <ToggleButtonGroup ref={selection.size === 1 ? revealShares : undefined} exclusive value={q} aria-label={l.name} disabled={disabled}
                    onChange={(_, value) => { if (value !== null) onQty(l, value); }}
                    sx={{ display: 'flex', mx: 1, mb: 1 }}>
                    {[0.5, 1].map(value => {
                      const share = value === 1 ? '1' : '1/2';
                      const amount = fmtMoney(lineSelectionAmount(u, value), currency);
                      return <ToggleButton key={value} value={value} aria-label={l.name + ' · ' + share + ' · ' + amount}
                        sx={{ flex: 1, minHeight: 48, px: 0.5, py: 1, flexWrap: 'wrap', gap: 0.5, fontVariantNumeric: 'tabular-nums',
                          '&.Mui-selected, &.Mui-selected:hover, &.Mui-selected:focus-visible': { bgcolor: ds.accentSoft, color: ds.ink, fontWeight: 700, boxShadow: 'inset 0 -3px ' + ds.accent } }}>
                        <strong>{share}</strong> {amount}
                      </ToggleButton>;
                    })}
                  </ToggleButtonGroup>
                )}
                {on && whole && (
                  <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 1.5, pb: 1 }}>
                    <Typography variant="body2" color="text.secondary">
                      {t('Ödenecek adet', 'Quantity to pay')}
                    </Typography>
                    <QtyStepper value={q} min={1} max={u.quantity} onChange={(n) => onQty(l, n)} label={t('{name} ödenecek adet', '{name}: quantity to pay', { name: l.name })} size={44} />
                  </Stack>
                )}
              </Box>
            );
          })}
        </Box>
      ) : (
        <PeoplePanel key={splitDisabled ? 'blocked' : itemsSplit ? 'saved' : 'draft'} currency={currency} lines={lines} split={itemsSplit} onSave={onSaveGroups} onPayGroup={onPayGroup} disabled={disabled || splitDisabled} />
      )}
    </Box>
  );
}

function PeoplePanel({
  currency,
  lines,
  split,
  onSave,
  onPayGroup,
  disabled,
}: {
  currency?: string;
  lines: readonly TicketLine[];
  split: ItemsSplit | null;
  onSave(groups: { label: string; lines: { lineId: string; quantity: number }[] }[] | null): void;
  onPayGroup(lines: { lineId: string; quantity: number }[], label: string): void;
  disabled?: boolean;
}) {
  const ds = useDs();
  const { t } = useLanguage();
  const unpaid = useMemo(() => lines.map(line => ({ line, open: lineUnpaid(line) }))
    .filter(({ open }) => !open.paid && open.net > 0), [lines]);
  const [people, setPeople] = useState(2);
  const [assign, setAssign] = useState<Map<string, number[]>>(() => new Map());
  const distribute = (id: string, quantities: number[]) => setAssign(prev => new Map(prev).set(id, quantities));

  if (split) {
    const openById = new Map(unpaid.map(({ line, open }) => [line.id, open]));
    const rounded = split.groups.some(g => !g.paid && g.lines.some(({ lineId, quantity }) => {
      const open = openById.get(lineId);
      return open && quantity < open.quantity && (quantity * open.net) % open.quantity !== 0;
    }));
    return (
      <Box sx={{ p: 1.5, overflow: 'auto' }}>
        {rounded && (
          <Typography variant="body2" sx={{ mb: 1 }}>
            {t('Her pay şimdi ödenirse alınacak tutarı gösterir. Kuruş farkı ödeme sırasına göre değişebilir.', 'Each share shows the amount due if paid now. Cent differences depend on the payment order.')}
          </Typography>
        )}
        <Box component="ul" aria-label={t('Kişiler', 'People')} sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1 }}>
          {split.groups.map((g, i) => (
            <Box component="li" key={i} sx={{ p: 1.5, border: `1px solid ${ds.line}`, borderRadius: '12px', opacity: g.paid ? 0.6 : 1 }}>
              <Stack direction="row" alignItems="center" spacing={1}>
                <Typography sx={{ fontWeight: 700, flex: 1 }}>{personLabel(t, g.label)}</Typography>
                <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(g.amount, currency)}</Typography>
                {g.paid ? (
                  <Chip size="small" label={t('Ödendi', 'Paid')} sx={{ bgcolor: ds.goodSoft, color: ds.good, fontWeight: 700 }} />
                ) : (
                  <Button variant="contained" onClick={() => onPayGroup(g.lines, g.label)} disabled={disabled || g.amount <= 0} sx={{ minHeight: 44 }} aria-label={t('{name} payını seç', '{name}: select share', { name: personLabel(t, g.label) })}>
                    {t('Seç', 'Select')}
                  </Button>
                )}
              </Stack>
              <Typography variant="body2" color="text.secondary">
                {g.lines.map((x) => `${qtyText(x.quantity)} × ${lines.find((l) => l.id === x.lineId)?.name ?? '—'}`).join(', ')}
              </Typography>
            </Box>
          ))}
        </Box>
        <Button onClick={() => onSave(null)} disabled={disabled} sx={{ mt: 1, minHeight: 44 }}>
          {t('Bölmeyi kaldır', 'Remove split')}
        </Button>
      </Box>
    );
  }

  const groups = Array.from({ length: people }, (_, i) => ({
    label: `Kişi ${i + 1}`, // Kayda geçer; ekranda `personLabel` ile terminalin dilinde.
    amount: 0,
    lines: [] as { lineId: string; quantity: number }[],
  }));
  let rounding = false;
  const rows = unpaid.map(({ line, open }) => {
    const canDivide = Number.isInteger(open.quantity) && open.quantity > 1;
    const previous = assign.get(line.id);
    const quantities = groups.map((_, i) => previous?.[i] ?? 0);
    const allocated = quantities.reduce((sum, q) => sum + q, 0);
    // A refreshed ticket may have fewer unpaid units than the draft.
    if (allocated > open.quantity || quantities.some(q => q && q !== open.quantity && (!canDivide || !Number.isInteger(q)))) {
      quantities.fill(0);
    }
    const remaining = { ...open };
    quantities.forEach((quantity, i) => {
      if (!quantity) return;
      const amount = lineSelectionAmount(remaining, quantity);
      groups[i].lines.push({ lineId: line.id, quantity });
      groups[i].amount += amount;
      if (quantity < open.quantity && (quantity * open.net) % open.quantity !== 0) rounding = true;
      remaining.net -= amount;
      remaining.quantity -= quantity;
    });
    return { line, open, canDivide, quantities, left: remaining.quantity, editing: canDivide && !!previous && !quantities.includes(open.quantity) };
  });
  const assigned = rows.filter(row => row.left === 0).length;
  const allAssigned = rows.length > 0 && assigned === rows.length;
  const valid = allAssigned && groups.every(group => group.lines.length && group.amount > 0);
  return (
    <Box sx={{ p: 1.5, overflow: 'auto' }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <Typography sx={{ flex: 1 }}>{t('Kişi sayısı', 'Guests')}</Typography>
        <QtyStepper value={people} min={disabled ? people : 2} max={disabled ? people : 20} onChange={n => {
          setPeople(n);
          setAssign(prev => new Map([...prev].map(([id, quantities]) => [id, quantities.slice(0, n)])));
        }} label={t('Kişi sayısı', 'Guests')} size={44} />
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        {t('{n} kalem dağıtıldı.', 'Items assigned: {n}', { n: `${assigned}/${unpaid.length}` })}
      </Typography>
      <Box component="ul" aria-label={t('Kalemleri kişilere ata', 'Assign items to people')} sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {rows.map(({ line: l, open, canDivide, quantities, left, editing }) => (
          <Box component="li" key={l.id} sx={{ py: 1, borderBottom: `1px solid ${ds.line}` }}>
            <Typography sx={{ fontWeight: 600 }}>
              {qtyText(open.quantity)} × {l.name} · {fmtMoney(open.net, currency)}
            </Typography>
            <Stack direction="row" useFlexGap spacing={0.75} sx={{ mt: 0.5, flexWrap: 'wrap' }} role="radiogroup" aria-label={t('{name} kime', '{name}: assign to', { name: l.name })}>
              {Array.from({ length: people }, (_, i) => {
                const on = quantities[i] === open.quantity;
                return (
                  <Chip
                    key={i}
                    role="radio"
                    aria-checked={on}
                    label={t('Kişi {n}', 'Person {n}', { n: i + 1 })}
                    disabled={disabled}
                    onClick={() => distribute(l.id, groups.map((_, j) => j === i ? open.quantity : 0))}
                    color={on ? 'primary' : 'default'}
                    variant={on ? 'filled' : 'outlined'}
                    sx={{ minHeight: 44, minWidth: 72, fontWeight: 600 }}
                  />
                );
              })}
            </Stack>
            {canDivide && !editing && (
              <Button
                disabled={disabled}
                aria-label={t('{name} adetlerini paylaştır', '{name}: divide quantity', { name: l.name })}
                sx={{ minHeight: 44 }}
                onClick={() => distribute(l.id, groups.map((_, i) =>
                  Math.floor(open.quantity / people) + Number(i < open.quantity % people)))}
              >
                {t('Adetleri paylaştır', 'Divide quantity')}
              </Button>
            )}
            {editing && (
              <Box sx={{ mt: 1 }}>
                <Typography variant="body2" aria-live="polite">
                  {left ? t('{n} adet daha dağıtın.', 'Assign {n} more.', { n: left }) : t('Adetleri değiştirmek için önce bir kişiden azaltın.', 'To change quantities, reduce one person first.')}
                </Typography>
                {groups.map(({ label }, i) => (
                  <Stack key={label} direction="row" alignItems="center" justifyContent="space-between" sx={{ mt: 0.5 }}>
                    <Typography>{personLabel(t, label)}</Typography>
                    <QtyStepper size={44} label={`${l.name} ${personLabel(t, label)} ${t('adet', 'quantity')}`} value={quantities[i]}
                      min={disabled ? quantities[i] : 0} max={quantities[i] + (disabled ? 0 : left)}
                      onChange={n => distribute(l.id, quantities.map((q, j) => i === j ? n : q))} />
                  </Stack>
                ))}
              </Box>
            )}
          </Box>
        ))}
      </Box>
      <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} sx={{ mt: 1 }} aria-live="polite">
        {groups.map(g => (
          <Typography key={g.label} variant="body2" fontWeight={700}>
            {g.label} · {fmtMoney(g.amount, currency)}
          </Typography>
        ))}
      </Stack>
      {rounding && <Typography variant="body2">{t('Kuruş farkı ödeme sırasına göre değişebilir.', 'Cent differences depend on the payment order.')}</Typography>}
      {allAssigned && !valid && <Typography role="status" variant="body2">{t('Her kişiye en az bir kuruşluk ürün atayın.', 'Assign at least one cent of items to each person.')}</Typography>}
      <Button
        variant="contained"
        fullWidth
        disabled={disabled || !valid}
        onClick={() => onSave(groups.map(({ label, lines }) => ({ label, lines })))}
        sx={{ mt: 1.5, minHeight: 52, fontWeight: 700 }}
      >
        {t('Bölmeyi kaydet', 'Save split')}
      </Button>
    </Box>
  );
}
