/**
 * Kapanan kasada "Fark nereden geldi?": beklenen nakdin parçaları ve farkı
 * açıklayabilecek kayıtlar (docs/sozlesme/kasa-farki-nedeni.md). Yalnız okur.
 */
import { Box, Button, Stack, Typography } from '@mui/material';
import { useQuery } from '@tanstack/react-query';
import { type ReactNode, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import { WhyDialog, WhyReason as Reason, WhyReasons, WhyRow as Row, WhySection } from '../../../../components/WhyDialog';
import { t as translate, tx } from '../../../../i18n';
import { useSession } from '../../../../lib/session';
import { countMoney } from '../../../pos/drawer/countMoney';
import { localInput } from '../../../pos/drawer/types';

type Kind = 'CASH' | 'CARD' | 'MOBILE';
export interface TillWhy {
  sessionId: string;
  cashier: string;
  openedAt: string;
  closedAt: string;
  note: string | null;
  expected: number;
  counted: number;
  diff: { cash: number; card: number; mobile: number };
  parts: { key: keyof typeof PART; amount: number; records: number }[];
  late: { amount: number; items: { id: string; amount: number; description: string | null; createdByName: string; createdAt: string }[] };
  /** Kasası yazılmamış giderler: o gün başka kasa da vardı, farktan düşülmez. */
  unassigned: TillWhy['late'];
  unexplained: number;
  hints: {
    swap: { recorded: Kind; actual: Kind; amount: number } | null;
    payments: { id: string; kind: Kind; name: string; amount: number; takenByName: string; createdAt: string; ticketNumber: number }[];
    moves: { id: string; kind: 'IN' | 'OUT' | 'DROP'; amount: number; reason: string | null; actor: string; createdAt: string }[];
    window: { from: string | null; to: string; diff: number } | null;
    opening: { left: number; opening: number; diff: number; explains: number } | null;
    kept: { amount: number; items: { id: string }[] };
  };
  history: { sessionId: string; closedAt: string; cashier: string; diff: number }[];
}

const PART = {
  OPENING: tx('Açılış'), SALES: tx('Nakit satış'), COLLECTIONS: tx('Cari tahsilat'), IN: tx('Para girişi'), REFUNDS: tx('Nakit iade'), OUT: tx('Para çıkışı'),
  DROP: tx('Kasadan gönderilen'), EXPENSES: tx('Kasadan gider'), TIPS: tx('Kasadan bahşiş'), OTHER: tx('Kapanıştan sonra değişen'),
};
const KIND: Record<Kind, string> = { CASH: tx('Nakit'), CARD: tx('Kart'), MOBILE: tx('Mobil') };

const gap = (n: number, currency: string) => (n === 0 ? translate('Fark yok') : translate(n < 0 ? tx('{miktar} eksik') : tx('{miktar} fazla'), { miktar: countMoney(Math.abs(n), currency) }));

function Body({ w, currency, tz }: { w: TillWhy; currency: string; tz: string }) {
  const money = (n: number) => countMoney(n, currency);
  const signed = (n: number) => (n > 0 ? '+' : '') + money(n);
  const short = (n: number) => gap(n, currency);
  const at = (d: string) => localInput(d, tz).replace('T', ' ');
  const expense = (e: TillWhy['late']['items'][number]) => <Row key={e.id} label={e.description || translate('Kasadan gider')} note={translate('{kisi}, {zaman} yazdı', { kisi: e.createdByName, zaman: at(e.createdAt) })} value={money(-e.amount)} />;
  const { diff, hints } = w;
  const others = (['card', 'mobile'] as const).filter((k) => diff[k]);

  const reasons: ReactNode[] = [];
  if (hints.swap) reasons.push(<Reason key="swap" text={translate('{yazilan} {tutar} eksik, {asil} aynı tutarda fazla. Ödeme yanlış türle yazılmış olabilir.', { yazilan: translate(KIND[hints.swap.recorded]), asil: translate(KIND[hints.swap.actual]), tutar: money(hints.swap.amount) })} />);
  for (const p of hints.payments)
    reasons.push(<Reason key={p.id} text={hints.swap
      ? translate('Bakılacak ödeme: adisyon #{no}, {yontem}, {tutar}, {zaman} ({kisi}).', { no: p.ticketNumber, yontem: p.name, tutar: money(p.amount), zaman: at(p.createdAt), kisi: p.takenByName })
      : translate('Eksik tutara eşit ödeme var: adisyon #{no}, {yontem}, {zaman} ({kisi}). Para alınmamış ya da başka türle ödenmiş olabilir.', { no: p.ticketNumber, yontem: p.name, zaman: at(p.createdAt), kisi: p.takenByName })} />);
  for (const m of hints.moves)
    reasons.push(<Reason key={m.id} text={translate('Farka eşit kayıt var: {tur}, {zaman} ({kisi}){sebep}. Para gerçekte kasaya girmemiş ya da kasadan çıkmamış olabilir.', { tur: translate(PART[m.kind]), zaman: at(m.createdAt), kisi: m.actor, sebep: m.reason ? `, ${m.reason}` : '' })} />);
  if (hints.kept.amount) reasons.push(<Reason key="kept" text={translate('İnternet kesikken alınan ama adisyona yazılamayan {tutar} kasada bırakılmış.', { tutar: money(hints.kept.amount) })} />);
  if (hints.opening) reasons.push(<Reason key="opening" text={translate('Önceki kapanışta {kalan} bırakılmış, kasa {acilis} ile açılmış. Açılış yanlış yazıldıysa farkın {fark} tutarı buradan gelir.', { kalan: money(hints.opening.left), acilis: money(hints.opening.opening), fark: money(hints.opening.explains) })} />);

  return (
    <Stack spacing={2.5}>
      <Box>
        <Typography variant="h5" component="p" sx={{ fontVariantNumeric: 'tabular-nums', color: diff.cash < 0 ? 'error.main' : diff.cash > 0 ? 'success.main' : undefined }}>
          {translate('Nakit')}: {short(diff.cash)}
        </Typography>
        {others.map((k) => <Typography key={k} color="text.secondary">{translate(KIND[k === 'card' ? 'CARD' : 'MOBILE'])}: {short(diff[k])}</Typography>)}
        {w.note && <Typography color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{translate('Yazılan neden: {neden}', { neden: w.note })}</Typography>}
      </Box>
      <WhySection label={translate('Nakit nasıl oluştu')}>
        {w.parts.map((p) => <Row key={p.key} label={translate(PART[p.key])} note={p.records ? translate('{n} kayıt', { n: p.records }) : undefined} value={p.key === 'OPENING' ? money(p.amount) : signed(p.amount)} />)}
        <Row strong label={translate('Olması gereken')} value={money(w.expected)} />
        <Row label={translate('Sayılan')} value={money(w.counted)} />
      </WhySection>
      {hints.window && (
        <WhySection title={translate('Fark ne zaman çıktı')}>
          <Typography>{hints.window.from
            ? translate('{once} sayımında fark yoktu. Fark {sonra} sayımında görüldü.', { once: at(hints.window.from), sonra: at(hints.window.to) })
            : translate('Günün ilk sayımında ({zaman}) da fark vardı: {fark}.', { zaman: at(hints.window.to), fark: short(hints.window.diff) })}</Typography>
        </WhySection>
      )}
      {w.late.items.length > 0 && (
        <WhySection title={translate('Kapanıştan sonra yazılan gider')}>
          {w.late.items.map(expense)}
          <Row strong label={translate('Açıklanamayan')} value={signed(w.unexplained)} tone={w.unexplained < 0 ? 'error.main' : undefined} />
        </WhySection>
      )}
      {w.unassigned.items.length > 0 && (
        <WhySection title={translate('Hangi kasadan ödendiği yazılmamış gider')}>
          <Typography variant="body2" color="text.secondary">{translate('O gün başka kasa da açıldı. Bu kasadan ödendiyse fark buradan gelebilir; hesaba katılmadı.')}</Typography>
          {w.unassigned.items.map(expense)}
        </WhySection>
      )}
      {(!!w.unexplained || !!others.length) && (reasons.length > 0 || !w.unassigned.items.length) && (
        <WhySection title={translate('Olası nedenler')}>
          <WhyReasons items={reasons} none={translate('Kayıtlarda bu farkı açıklayan bir şey bulunamadı. Yazılmamış para çıkışı ya da yanlış para üstü olabilir.')} />
        </WhySection>
      )}
      {w.history.length > 0 && (
        <WhySection title={translate('Bu kasanın önceki kapanışları')}>
          {w.history.map((h) => <Row key={h.sessionId} label={at(h.closedAt)} note={h.cashier} value={short(h.diff)} />)}
        </WhySection>
      )}
    </Stack>
  );
}

function TillWhyDialog({ branchId, sessionId, currency, tz, onClose }: { branchId: string; sessionId: string; currency: string; tz: string; onClose(): void }) {
  const { api, accountId } = useSession();
  const why = useQuery({ queryKey: ['pos-kasa-neden', accountId, branchId, sessionId], queryFn: () => api.get<TillWhy>(`/pos-admin/drawers/${branchId}/sessions/${sessionId}/why`) });
  return (
    <WhyDialog title={translate('Kasa farkı nereden geldi?')} error={why.error} retry={() => void why.refetch()} onClose={onClose}
      task={why.data && { branchId, title: translate('Kasa farkını araştır'), description: [localInput(why.data.closedAt, tz).replace('T', ' '), why.data.cashier, ...(['cash', 'card', 'mobile'] as const).filter((k) => why.data.diff[k]).map((k) => `${translate(KIND[k === 'cash' ? 'CASH' : k === 'card' ? 'CARD' : 'MOBILE'])}: ${gap(why.data.diff[k], currency)}`)].join(' · ') }}>
      {why.data && <Body w={why.data} currency={currency} tz={tz} />}
    </WhyDialog>
  );
}

/** Farkı olan kapanışın altındaki düğme; fark yoksa hiçbir şey çizmez. */
export function TillWhyButton(props: { branchId: string; sessionId: string; currency: string; tz: string; diff?: { cash: number; card: number; mobile: number } }) {
  const { diff, ...rest } = props;
  const [open, setOpen] = useState(false);
  if (!diff || !(diff.cash || diff.card || diff.mobile)) return null;
  return <>
    <Button sx={{ alignSelf: 'flex-start', minHeight: 44 }} onClick={() => setOpen(true)}>{translate('Fark nereden geldi?')}</Button>
    {open && <TillWhyDialog {...rest} onClose={() => setOpen(false)} />}
  </>;
}

/** Ana sayfadaki satırdan gelince (`?fark=`) pencere kendiliğinden açılır; o günün listesi beklenmez. */
export function TillWhyFromLink(props: { branchId: string; currency: string; tz: string }) {
  const [params, setParams] = useSearchParams();
  const sessionId = params.get('fark');
  if (!sessionId) return null;
  return <TillWhyDialog {...props} sessionId={sessionId} onClose={() => setParams((p) => { p.delete('fark'); return p; }, { replace: true })} />;
}
