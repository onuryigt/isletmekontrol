/**
 * Ödeme ekranının kalem paneli: kalem bazlı seçim (kısmi adetle) ve kişiye
 * göre bölme. Ödenmiş kalem soluk, üstü çizili ve "Ödendi" rozetiyle durur,
 * seçilemez; "Tümünü seç" yalnız ödenmemişleri seçer. Kişiye göre bölmede
 * kalemler kişilere dokunarak atanır ve sunucuya SET_SPLIT (ITEMS) gider.
 */
import CheckBoxIcon from '@mui/icons-material/CheckBox';
import CheckBoxOutlineBlankIcon from '@mui/icons-material/CheckBoxOutlineBlank';
import { Box, Button, ButtonBase, Chip, Stack, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import { useMemo, useState } from 'react';

import { useDs } from '../../../design/ds';
import { fmtMoney } from '../../../lib/format';
import type { TicketLine, TicketSplit } from '../../../lib/pos';
import { qtyText } from '../ticketModel';
import { QtyStepper, useFocusRing } from '../ui';
import { lineSelectionAmount, lineUnpaid, type Selection } from './paymentModel';

type ItemsSplit = Extract<TicketSplit, { mode: 'ITEMS' }>;

export function SplitPanel({
  lines,
  selection,
  onToggle,
  onQty,
  onSelectAll,
  onClear,
  split,
  onSaveGroups,
  onPayGroup,
  disabled,
}: {
  lines: readonly TicketLine[];
  selection: Selection;
  onToggle(l: TicketLine): void;
  onQty(l: TicketLine, q: number): void;
  onSelectAll(): void;
  onClear(): void;
  split: TicketSplit | null | undefined;
  onSaveGroups(groups: { label: string; lines: { lineId: string; quantity: number }[] }[] | null): void;
  /** Kişinin kalemlerini seçer. */
  onPayGroup(lines: { lineId: string; quantity: number }[]): void;
  disabled?: boolean;
}) {
  const ds = useDs();
  const ring = useFocusRing();
  const [tab, setTab] = useState<'lines' | 'people'>(split?.mode === 'ITEMS' ? 'people' : 'lines');
  const unpaidCount = lines.filter((l) => !lineUnpaid(l).paid).length;
  const itemsSplit = split?.mode === 'ITEMS' ? (split as ItemsSplit) : null;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 1.5, py: 1 }}>
        <ToggleButtonGroup size="small" exclusive value={tab} onChange={(_, v) => { if (v) { onClear(); setTab(v); } }} aria-label="Kalem paneli">
          <ToggleButton value="lines" sx={{ minHeight: 44, px: 2 }}>
            Kalemler
          </ToggleButton>
          <ToggleButton value="people" sx={{ minHeight: 44, px: 2 }}>
            Kişilere böl
          </ToggleButton>
        </ToggleButtonGroup>
        <Box sx={{ flex: 1 }} />
        {tab === 'lines' && (
          selection.size ? (
            <Button onClick={onClear} disabled={disabled} sx={{ minHeight: 44 }}>
              Seçimi kaldır
            </Button>
          ) : (
            <Button onClick={onSelectAll} disabled={disabled || !unpaidCount} sx={{ minHeight: 44 }}>
              Tümünü seç
            </Button>
          )
        )}
      </Stack>
      {tab === 'lines' ? (
        <Box component="ul" aria-label="Ödenecek kalemler" sx={{ listStyle: 'none', m: 0, p: 0, overflow: 'auto', minHeight: 0 }}>
          {lines.map((l) => {
            const u = lineUnpaid(l);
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
                  aria-label={`${l.name}, ${u.paid ? 'ödendi' : `${qtyText(u.quantity)} adet ödenmedi, ${fmtMoney(u.net)}`}`}
                  sx={{ width: '100%', minHeight: 52, px: 1.5, py: 0.75, justifyContent: 'flex-start', textAlign: 'left', gap: 1, ...ring }}
                >
                  {on ? <CheckBoxIcon sx={{ color: ds.accent }} /> : <CheckBoxOutlineBlankIcon sx={{ color: u.paid ? ds.ink3 : ds.ink2 }} />}
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography sx={{ fontWeight: 600, textDecoration: u.paid ? 'line-through' : 'none' }} noWrap>
                      {qtyText(l.quantity)} × {l.name}
                    </Typography>
                    {paidQ > 0 && !u.paid && (
                      <Typography variant="body2" sx={{ color: ds.ink3 }}>
                        {qtyText(paidQ)} adet ödendi · {qtyText(u.quantity)} kaldı
                      </Typography>
                    )}
                  </Box>
                  {u.paid ? (
                    <Chip size="small" label="Ödendi" sx={{ bgcolor: ds.goodSoft, color: ds.good, fontWeight: 700 }} />
                  ) : (
                    <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(on ? lineSelectionAmount(u, q) : u.net)}</Typography>
                  )}
                </ButtonBase>
                {on && whole && (
                  <Stack direction="row" alignItems="center" spacing={1} sx={{ px: 1.5, pb: 1 }}>
                    <Typography variant="body2" color="text.secondary">
                      Ödenecek adet
                    </Typography>
                    <QtyStepper value={q} min={1} max={u.quantity} onChange={(n) => onQty(l, n)} label={`${l.name} ödenecek adet`} size={44} />
                  </Stack>
                )}
              </Box>
            );
          })}
        </Box>
      ) : (
        <PeoplePanel lines={lines} split={itemsSplit} onSave={onSaveGroups} onPayGroup={onPayGroup} disabled={disabled} />
      )}
    </Box>
  );
}

function PeoplePanel({
  lines,
  split,
  onSave,
  onPayGroup,
  disabled,
}: {
  lines: readonly TicketLine[];
  split: ItemsSplit | null;
  onSave(groups: { label: string; lines: { lineId: string; quantity: number }[] }[] | null): void;
  onPayGroup(lines: { lineId: string; quantity: number }[]): void;
  disabled?: boolean;
}) {
  const ds = useDs();
  const unpaid = useMemo(() => lines.filter((l) => !lineUnpaid(l).paid), [lines]);
  const [people, setPeople] = useState(2);
  const [assign, setAssign] = useState<Map<string, number>>(() => new Map());

  if (split) {
    return (
      <Box sx={{ p: 1.5, overflow: 'auto' }}>
        <Box component="ul" aria-label="Kişiler" sx={{ listStyle: 'none', m: 0, p: 0, display: 'grid', gap: 1 }}>
          {split.groups.map((g, i) => (
            <Box component="li" key={i} sx={{ p: 1.5, border: `1px solid ${ds.line}`, borderRadius: '12px', opacity: g.paid ? 0.6 : 1 }}>
              <Stack direction="row" alignItems="center" spacing={1}>
                <Typography sx={{ fontWeight: 700, flex: 1 }}>{g.label}</Typography>
                <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>{fmtMoney(g.amount)}</Typography>
                {g.paid ? (
                  <Chip size="small" label="Ödendi" sx={{ bgcolor: ds.goodSoft, color: ds.good, fontWeight: 700 }} />
                ) : (
                  <Button variant="contained" onClick={() => onPayGroup(g.lines)} disabled={disabled} sx={{ minHeight: 44 }} aria-label={`${g.label} payını seç`}>
                    Seç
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
          Bölmeyi kaldır
        </Button>
      </Box>
    );
  }

  const groups = Array.from({ length: people }, (_, i) => {
    const rows = unpaid.filter(l => assign.get(l.id) === i);
    return {
      label: `Kişi ${i + 1}`,
      amount: rows.reduce((n, l) => n + lineUnpaid(l).net, 0),
      lines: rows.map(l => ({ lineId: l.id, quantity: lineUnpaid(l).quantity })),
    };
  }).filter(g => g.lines.length);
  const assigned = groups.reduce((n, g) => n + g.lines.length, 0);
  const allAssigned = unpaid.length > 0 && assigned === unpaid.length;
  return (
    <Box sx={{ p: 1.5, overflow: 'auto' }}>
      <Stack direction="row" alignItems="center" spacing={1} sx={{ mb: 1 }}>
        <Typography sx={{ flex: 1 }}>Kişi sayısı</Typography>
        <QtyStepper value={people} min={2} max={20} onChange={n => {
          setPeople(n);
          setAssign(prev => new Map([...prev].filter(([, index]) => index < n)));
        }} label="Kişi sayısı" size={44} />
      </Stack>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Her ürün için bir kişi seçin. {assigned}/{unpaid.length} kalem dağıtıldı.
      </Typography>
      <Box component="ul" aria-label="Kalemleri kişilere ata" sx={{ listStyle: 'none', m: 0, p: 0 }}>
        {unpaid.map((l) => (
          <Box component="li" key={l.id} sx={{ py: 1, borderBottom: `1px solid ${ds.line}` }}>
            <Typography sx={{ fontWeight: 600 }}>
              {qtyText(lineUnpaid(l).quantity)} × {l.name} · {fmtMoney(lineUnpaid(l).net)}
            </Typography>
            <Stack direction="row" spacing={0.75} sx={{ mt: 0.5, flexWrap: 'wrap', rowGap: 0.75 }} role="radiogroup" aria-label={`${l.name} kime`}>
              {Array.from({ length: people }, (_, i) => {
                const on = assign.get(l.id) === i;
                return (
                  <Chip
                    key={i}
                    role="radio"
                    aria-checked={on}
                    label={`Kişi ${i + 1}`}
                    onClick={() => setAssign((m) => new Map(m).set(l.id, i))}
                    color={on ? 'primary' : 'default'}
                    variant={on ? 'filled' : 'outlined'}
                    sx={{ minHeight: 44, minWidth: 72, fontWeight: 600 }}
                  />
                );
              })}
            </Stack>
          </Box>
        ))}
      </Box>
      <Stack direction="row" useFlexGap flexWrap="wrap" spacing={1} sx={{ mt: 1 }} aria-live="polite">
        {groups.map(g => (
          <Typography key={g.label} variant="body2" fontWeight={700}>
            {g.label} · {fmtMoney(g.amount)}
          </Typography>
        ))}
      </Stack>
      <Button
        variant="contained"
        fullWidth
        disabled={disabled || !allAssigned || groups.length < 2}
        onClick={() => onSave(groups.map(({ label, lines }) => ({ label, lines })))}
        sx={{ mt: 1.5, minHeight: 52, fontWeight: 700 }}
      >
        Bölmeyi kaydet
      </Button>
    </Box>
  );
}
