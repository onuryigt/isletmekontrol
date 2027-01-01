/**
 * Ödeme raporları (POS-5): ödemeler (durum, yöntem, banka, kaynak, silinmiş
 * süzgeçleri — Kardo /accounting/transactions), bahşiş, iadeler, ödenmez,
 * bekleyen kart ödemeleri, puan ile satışlar (Kardo /reports/point-sales),
 * personel tüketimi (Kardo İkram ve Personel › Personel), Loyalty ürünleri
 * (Kardo /loyalty/products) ve cari bakiyeleri. Süzgeçler adreste; her
 * sekme CSV indirilir. Fiş numarası fiş ayrıntısını açar.
 * POS-10b: çevrimdışı alınan ödemelerin işareti ve süzgeci, "sonra eşle"
 * kart ödemelerinin eşlenmesi ve kasa farkı sekmesi.
 * adisyon2: tutar hatalı adisyona "incelendi / uzlaştırıldı" işareti ve notu
 * (işaretliler varsayılan olarak gizli; tutar sonradan değişirse işaret düşer),
 * günlük hesap tablosunun PDF'i.
 */
import DownloadIcon from '@mui/icons-material/Download';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import CloudOffIcon from '@mui/icons-material/CloudOff';
import { Alert, Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, FormControlLabel, Link, MenuItem, Pagination, Radio, RadioGroup, Switch, Stack, Tab, Table, TableBody, TableCell, TableHead, TableRow, Tabs, TextField, Typography } from '@mui/material';
import { StackedTable } from '../../../components/table/StackedTable';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink, useSearchParams } from 'react-router-dom';

import { EmptyState, ErrorAlert, Loading, PageHeader } from '../../../components/common';
import { FilterRow, KEEP_VISIBLE, SectionCard, StatusBadge } from '../../../components/ui';
import { saveBlob } from '../../../lib/download';
import { fmtDate, fmtDateTime, fmtMoney } from '../../../lib/format';
import { usePosMenu } from '../../../lib/posPanel';
import {
  type DailyMethodColumn,
  isPaged,
  LINE_FLAG_FILTERS,
  LINE_STATE_TEXT,
  MATCH_TEXT,
  type MismatchReview,
  type MismatchReviewStatus,
  MISMATCH_REVIEW_TEXT,
  mismatchReviewPath,
  MISMATCH_TOLERANCES,
  linesDrillSearch,
  paymentsDrillSearch,
  PAYMENT_STATUS_TEXT,
  parseReportFilters,
  payKindText,
  providerText,
  REPORT_PAGE_SIZE,
  REPORT_TABS,
  reportCsvPath,
  reportPdfPath,
  type ReportFilters,
  type ReportPage,
  reportPath,
  reportRows,
  reportSearch,
  type ReportTab,
  toCsv,
  useReport,
} from '../../../lib/posPayments';
import { canAny } from '../../../lib/permissions';
import { moduleOn } from '../../../lib/modules';
import { useAccess, useSession } from '../../../lib/session';
import { t as translate, tx, currentLocale } from '../../../i18n';
import { TipRates } from './TipRates';

type Row = Record<string, unknown>;
const numeric = { fontVariantNumeric: 'tabular-nums' } as const;
const str = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));
const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && !Number.isNaN(Number(v)) ? Number(v) : null);
const pick = (r: Row, ...keys: string[]) => {
  for (const k of keys) if (r[k] !== null && r[k] !== undefined && r[k] !== '') return r[k];
  return null;
};
const money = (v: unknown) => (num(v) === null ? '–' : fmtMoney(num(v)!));
const when = (v: unknown) => (str(v) ? fmtDateTime(String(v)) : '–');
const day = (v: unknown) => (str(v) ? fmtDate(String(v).slice(0, 10)) : '–');

interface Col {
  key: string;
  label: string;
  align?: 'right';
  cell(r: Row): ReactNode;
  /** Tarayıcıda CSV (sayfasız raporlar). */
  csv?(r: Row): string | number | null;
}

/** Kuruş → CSV'de TL ("12,50"). */
const tlOf = (v: unknown) => (num(v) === null ? null : (num(v)! / 100).toFixed(2).replace('.', ','));

/** Fiş numarası: satış kaydı varsa fiş ayrıntısını açar. */
function TicketLink({ r }: { r: Row }) {
  const n = pick(r, 'ticketNumber', 'number');
  const saleId = str(pick(r, 'saleId', 'ticketSaleId'));
  if (n === null) return <>–</>;
  return saleId ? (
    <Link component={RouterLink} to={`/panel/fisler?fis=${saleId}`} aria-label={translate('Fiş {fis} ayrıntısı', { fis: String(n) })}>
      #{String(n)}
    </Link>
  ) : (
    <>#{String(n)}</>
  );
}

const sub = (main: ReactNode, extra: string | null) => (
  <>
    {main}
    {extra && (
      <Box component="span" sx={{ display: 'block', fontSize: 12, color: 'text.secondary' }}>
        {extra}
      </Box>
    )}
  </>
);

/** POS-10b: çevrimdışı alınan ödemenin işareti (cihaz saatiyle). */
function OfflineMark({ r }: { r: Row }) {
  if (!r.offline) return null;
  return <Chip size="small" variant="outlined" icon={<CloudOffIcon />} label={translate('Çevrimdışı')} title={str(r.clientAt) ? translate('Cihazda alındı: {tarih}', { tarih: fmtDateTime(String(r.clientAt)) }) : translate('Çevrimdışı alındı, bağlantı gelince işlendi.')} sx={{ mt: 0.5, height: 22 }} />;
}

const consentLabels: Record<string, string> = { yes:tx('Evet'), no:tx('Hayır'), unknown:tx('Bilgi yok') };
const activityStatus: Record<string, string> = { SUCCESS: tx('İşlendi'), VOIDED: tx('Geri alındı'), PENDING: tx('Beklemede'), FAILED: tx('Reddedildi') };

const COLUMNS: Record<ReportTab, Col[]> = {
  // Günlük hesap: sütunlar dönemin ödeme yöntemlerine göre kurulur (DailyMethodsTable).
  'daily-methods': [],
  'sold-lines': [
    { key: 'at', label: tx('Eklenme'), cell: (r) => when(r.createdAt) },
    { key: 'ticket', label: tx('Fiş'), cell: (r) => sub(<TicketLink r={r} />, str(r.tableName)) },
    {
      key: 'item',
      label: tx('Ürün'),
      cell: (r) => sub(str(r.name) ?? '–', [str(r.categoryName), Array.isArray(r.options) && r.options.length ? translate('Seçenekler: {secenekler}', { secenekler: (r.options as string[]).join(', ') }) : null].filter(Boolean).join(' · ') || null),
    },
    { key: 'qty', label: tx('Adet'), align: 'right', cell: (r) => (num(r.quantity) ?? 0).toLocaleString(currentLocale()) },
    { key: 'unit', label: tx('Birim fiyat'), align: 'right', cell: (r) => money(r.unitPrice) },
    { key: 'amount', label: tx('Tutar'), align: 'right', cell: (r) => money(r.amount) },
    { key: 'discount', label: tx('İndirim'), align: 'right', cell: (r) => (num(r.discount) ? money(r.discount) : '–') },
    { key: 'net', label: tx('Net'), align: 'right', cell: (r) => money(r.net) },
    {
      key: 'state',
      label: tx('Durum'),
      cell: (r) => {
        const st = LINE_STATE_TEXT[String(r.state)] ?? { label: String(r.stateLabel ?? r.state ?? '–'), status: 'info' as const };
        return sub(<StatusBadge status={st.status} label={translate(st.label)} />, str(r.reason));
      },
    },
    { key: 'note', label: tx('Not'), cell: (r) => str(r.note) ?? '–' },
    { key: 'by', label: tx('Ekleyen'), cell: (r) => str(r.addedByName) ?? '–' },
    { key: 'removed', label: tx('Silen'), cell: (r) => sub(str(r.removedByName) ?? '–', str(r.removedAt) ? when(r.removedAt) : null) },
  ],
  'mismatch-count': [
    { key: 'day', label: tx('İş günü'), cell: (r) => sub(day(r.businessDate), str(r.branchName)) },
    { key: 'ticket', label: tx('Fiş'), cell: (r) => sub(<TicketLink r={r} />, str(r.tableName)) },
    { key: 'closed', label: tx('Kapanış'), cell: (r) => sub(when(r.closedAt), str(r.closedByName)) },
    { key: 'total', label: tx('Toplam'), align: 'right', cell: (r) => sub(money(r.total), num(r.discount) ? translate('İndirim {tutar}', { tutar: fmtMoney(num(r.discount)!) }) : null) },
    { key: 'paid', label: tx('Ödenen'), align: 'right', cell: (r) => money(r.paid) },
    { key: 'diff', label: tx('Fark'), align: 'right', cell: (r) => sub(money(r.diff), null) },
    { key: 'side', label: tx('Tür'), cell: (r) => <StatusBadge status={r.side === 'OVER' ? 'behind' : 'critical'} label={str(r.sideLabel) ?? '–'} /> },
    {
      key: 'review',
      label: tx('İşaret'),
      cell: (r) => <ReviewCell review={(r.review as MismatchReview | null) ?? null} />,
      csv: (r) => {
        const v = r.review as MismatchReview | null;
        return v ? `${v.statusLabel}${v.stale ? translate(' (tutar değişti)') : ''}${v.note ? `: ${v.note}` : ''}` : '';
      },
    },
    {
      key: 'payments',
      label: tx('Ödemeler'),
      cell: (r) =>
        Array.isArray(r.payments) && r.payments.length ? (
          <Box component="ul" sx={{ m: 0, pl: 2 }}>
            {(r.payments as { name: string; amount: number; statusLabel: string; status: string }[]).map((p, i) => (
              <Box component="li" key={i} sx={['VOIDED', 'FAILED', 'RETURNED'].includes(p.status) ? { color: 'text.secondary', textDecoration: 'line-through' } : undefined}>
                {p.name} {fmtMoney(p.amount)} · {p.statusLabel}
              </Box>
            ))}
          </Box>
        ) : (
          translate('Ödeme yok')
        ),
    },
  ],
  payments: [
    { key: 'at', label: tx('Zaman'), cell: (r) => (r.offline ? <>{when(pick(r, 'createdAt', 'at'))}<Box><OfflineMark r={r} /></Box></> : when(pick(r, 'createdAt', 'at'))) },
    { key: 'ticket', label: tx('Fiş'), cell: (r) => <TicketLink r={r} /> },
    { key: 'branch', label: tx('Şube'), cell: (r) => str(r.branchName) ?? '–' },
    { key: 'method', label: tx('Yöntem'), cell: (r) => sub(str(r.methodName) ?? payKindText(String(r.kind ?? '')), [providerText(str(r.provider)), str(r.cardLast4) ? `•••• ${r.cardLast4}` : null].filter(Boolean).join(' · ') || null) },
    {
      key: 'status',
      label: tx('Durum'),
      cell: (r) => {
        const s = String(r.status ?? 'SUCCESS') as keyof typeof PAYMENT_STATUS_TEXT;
        const b = PAYMENT_STATUS_TEXT[s] ?? { label: str(r.statusLabel) ?? s, status: 'locked' as const };
        const m = str(r.matchStatus) ? MATCH_TEXT[String(r.matchStatus)] : null;
        return (
          <>
            {sub(<StatusBadge status={b.status} label={str(r.statusLabel) ?? translate(b.label)} />, [str(r.failureMessage), str(r.voidedByName) ? translate('Silen: {kisi}', { kisi: String(r.voidedByName) }) : null, str(r.voidReason)].filter(Boolean).join(' · ') || null)}
            {m && (
              <Box sx={{ mt: 0.5 }}>
                {sub(<StatusBadge status={m.status} label={translate('Kart: {eslesme}', { eslesme: str(r.matchLabel) ?? translate(m.label) })} />, [str(r.matchedByName), str(r.matchNote)].filter(Boolean).join(' · ') || null)}
              </Box>
            )}
          </>
        );
      },
    },
    { key: 'source', label: tx('Kaynak'), cell: (r) => sub(str(r.sourceLabel) ?? str(r.source) ?? '–', str(r.terminalName)) },
    { key: 'bank', label: tx('Banka'), cell: (r) => sub(str(r.bankName) ?? '–', str(r.authCode) ? translate('Onay {kod}', { kod: String(r.authCode) }) : null) },
    { key: 'by', label: tx('Alan'), cell: (r) => str(r.takenByName) ?? '–' },
    { key: 'amount', label: tx('Tutar'), align: 'right', cell: (r) => sub(money(r.amount), num(r.tip) ? translate('+ {tutar} bahşiş', { tutar: fmtMoney(num(r.tip)!) }) : null) },
  ],
  tips: [
    { key: 'day', label: tx('İş günü'), cell: (r) => day(r.businessDate) },
    { key: 'branch', label: tx('Şube'), cell: (r) => str(r.branchName) ?? '–' },
    { key: 'staff', label: tx('Personel'), cell: (r) => str(r.staffName) ?? '–' },
    { key: 'method', label: tx('Yöntem'), cell: (r) => str(r.methodName) ?? '–' },
    { key: 'count', label: tx('Ödeme'), align: 'right', cell: (r) => String(num(r.count) ?? '–') },
    { key: 'payout', label: tx('Kasadan nakit ödenecek'), align: 'right', cell: (r) => money(r.cashPayout) },
    { key: 'tip', label: tx('Bahşiş'), align: 'right', cell: (r) => money(r.tip) },
  ],
  refunds: [
    { key: 'at', label: tx('Zaman'), cell: (r) => when(r.createdAt) },
    { key: 'ticket', label: tx('Fiş'), cell: (r) => <TicketLink r={r} /> },
    { key: 'kind', label: tx('Tür'), cell: (r) => str(r.kindLabel) ?? (r.kind === 'FULL' ? translate('Tam iade') : translate('Kısmi iade')) },
    { key: 'lines', label: tx('Kalemler|belge'), cell: (r) => (Array.isArray(r.lines) ? (r.lines as { name: string; quantity: number }[]).map((l) => `${l.quantity} × ${l.name}`).join(', ') || '–' : '–') },
    { key: 'methods', label: tx('Geri ödeme'), cell: (r) => (Array.isArray(r.methods) ? (r.methods as { name: string; amount: number }[]).map((m) => `${m.name} ${fmtMoney(m.amount)}`).join(', ') || '–' : '–') },
    { key: 'reason', label: tx('Sebep'), cell: (r) => sub(str(r.reason) ?? '–', [str(r.byName), str(r.approverName) ? translate('onay: {kisi}', { kisi: String(r.approverName) }) : null].filter(Boolean).join(' · ') || null) },
    { key: 'amount', label: tx('Tutar'), align: 'right', cell: (r) => money(r.amount) },
  ],
  unpaid: [
    { key: 'at', label: tx('Zaman'), cell: (r) => when(r.createdAt) },
    { key: 'ticket', label: tx('Fiş'), cell: (r) => <TicketLink r={r} /> },
    { key: 'table', label: tx('Masa'), cell: (r) => str(r.tableName) ?? '–' },
    { key: 'items', label: tx('Kalemler|belge'), cell: (r) => (Array.isArray(r.items) ? (r.items as { name: string }[]).map((i) => i.name).join(', ') || '–' : '–') },
    { key: 'reason', label: tx('Sebep'), cell: (r) => sub(str(r.reason) ?? '–', str(r.note)) },
    { key: 'by', label: tx('Yapan'), cell: (r) => sub(str(r.takenByName) ?? '–', str(r.approverName) ? translate('onay: {kisi}', { kisi: String(r.approverName) }) : null) },
    { key: 'amount', label: tx('Liste değeri'), align: 'right', cell: (r) => money(r.amount) },
  ],
  pending: [
    { key: 'at', label: tx('İstek'), cell: (r) => when(pick(r, 'requestedAt', 'createdAt')) },
    { key: 'ticket', label: tx('Fiş'), cell: (r) => <TicketLink r={r} /> },
    { key: 'branch', label: tx('Şube'), cell: (r) => sub(str(r.branchName) ?? '–', str(r.tableName)) },
    { key: 'method', label: tx('Yöntem'), cell: (r) => str(r.methodName) ?? '–' },
    { key: 'status', label: tx('Durum'), cell: (r) => <StatusBadge status="behind" label={str(r.statusLabel) ?? translate('Bekliyor')} /> },
    { key: 'terminal', label: tx('Terminal'), cell: (r) => sub(str(r.terminalName) ?? '–', str(r.takenByName)) },
    { key: 'age', label: tx('Bekleme'), align: 'right', cell: (r) => (num(r.ageSeconds) === null ? '–' : ageText(num(r.ageSeconds)!)) },
    { key: 'amount', label: tx('Tutar'), align: 'right', cell: (r) => money(r.amount) },
  ],
  'cash-diffs': [
    { key: 'at', label: tx('Kayıt'), cell: (r) => sub(when(r.createdAt), str(r.clientAt) ? translate('Cihazda: {tarih}', { tarih: fmtDateTime(String(r.clientAt)) }) : null) },
    { key: 'ticket', label: tx('Fiş'), cell: (r) => <TicketLink r={r} /> },
    { key: 'branch', label: tx('Şube'), cell: (r) => sub(str(r.branchName) ?? '–', str(r.terminalName)) },
    { key: 'resolution', label: tx('Karar'), cell: (r) => <StatusBadge status={r.resolution === 'KEPT' ? 'behind' : 'locked'} label={str(r.resolutionLabel) ?? String(r.resolution ?? '')} /> },
    { key: 'reason', label: tx('Neden'), cell: (r) => sub(str(r.reasonLabel) ?? '–', str(r.note)) },
    { key: 'by', label: tx('Personel'), cell: (r) => str(r.staffName) ?? '–' },
    { key: 'amount', label: tx('Tutar'), align: 'right', cell: (r) => money(r.amount) },
  ],
  'loyalty-cards': [
    { key: 'customer', label: tx('Müşteri'), cell: r => str(r.customer), csv: r => str(r.customer) },
    { key: 'code', label: tx('Kart kodu'), cell: r => str(r.code), csv: r => str(r.code) },
    { key: 'email', label: translate('E-posta'), cell: r => str(r.email) || '–', csv: r => str(r.email) },
    { key: 'verified', label: tx('Doğrulandı'), cell: r => translate(consentLabels[String(r.verified)] ?? ''), csv: r => translate(consentLabels[String(r.verified)] ?? '') },
    { key: 'campaign', label: tx('İzin|rıza'), cell: r => translate(consentLabels[String(r.campaign)] ?? ''), csv: r => translate(consentLabels[String(r.campaign)] ?? '') },
  ],
  'loyalty-activity': [
    { key: 'at', label: tx('Tarih'), cell: r => when(r.createdAt), csv: r => str(r.createdAt) },
    { key: 'customer', label: tx('Müşteri'), cell: r => str(r.customer), csv: r => str(r.customer) },
    { key: 'kind', label: tx('Hareket'), cell: r => str(r.kind), csv: r => str(r.kind) },
    { key: 'status', label: tx('Durum'), cell: r => translate(activityStatus[String(r.status)] ?? ''), csv: r => translate(activityStatus[String(r.status)] ?? '') },
    { key: 'points', label: tx('Bakiye değişimi'), cell: r => num(r.points) ?? '–', csv: r => num(r.points) },
    { key: 'amount', label: tx('İşlem tutarı'), cell: r => money(r.amount), csv: r => tlOf(r.amount) },
    { key: 'receipt', label: tx('Fiş'), cell: r => r.saleId ? <Link component={RouterLink} to={`/panel/fisler?fis=${r.saleId}`}>{translate('Fişi aç')}</Link> : '–' },
  ],
  'loyalty-tickets': [
    { key: 'at', label: tx('Tarih'), cell: r => when(r.createdAt), csv: r => str(r.createdAt) },
    { key: 'ticket', label: tx('Adisyon no'), cell: r => <TicketLink r={r} />, csv: r => num(r.ticketNumber) },
    { key: 'customer', label: tx('Müşteri'), cell: r => sub(str(r.customer), str(r.branchName)), csv: r => str(r.customer) },
    { key: 'mode', label: tx('Mod'), cell: r => str(r.mode), csv: r => str(r.mode) },
    { key: 'discount', label: tx('Sadakat indirimi'), align: 'right', cell: r => money(r.discount), csv: r => tlOf(r.discount) },
    { key: 'refunded', label: tx('İade'), align: 'right', cell: r => money(r.refunded), csv: r => tlOf(r.refunded) },
    { key: 'amount', label: tx('Fiş toplamı'), align: 'right', cell: r => money(r.amount), csv: r => tlOf(r.amount) },
    { key: 'actions', label: tx('İşlemler|eylem'), cell: r => <Link component={RouterLink} to={`/panel/fisler?fis=${r.saleId}`}>{translate('Fişi aç')}</Link> },
  ],
  'point-sales': [
    { key: 'at', label: tx('Zaman'), cell: (r) => when(pick(r, 'createdAt', 'date')), csv: (r) => str(pick(r, 'createdAt', 'date')) },
    { key: 'ticket', label: tx('Fiş'), cell: (r) => <TicketLink r={r} />, csv: (r) => str(r.ticketNumber) },
    { key: 'staff', label: tx('Personel'), cell: (r) => sub(str(r.staffName) ?? '–', str(r.branchName)), csv: (r) => str(r.staffName) },
    { key: 'item', label: tx('Ürün'), cell: (r) => sub(str(r.name) ?? '–', str(r.categoryName)), csv: (r) => str(r.name) },
    { key: 'qty', label: tx('Adet'), align: 'right', cell: (r) => (num(r.quantity) ?? 0).toLocaleString(currentLocale()), csv: (r) => num(r.quantity) },
    { key: 'points', label: tx('Puan'), align: 'right', cell: (r) => (num(r.points) ?? 0).toLocaleString(currentLocale()), csv: (r) => num(r.points) },
    { key: 'value', label: tx('Liste değeri'), align: 'right', cell: (r) => money(pick(r, 'listValue', 'amount')), csv: (r) => tlOf(pick(r, 'listValue', 'amount')) },
  ],
  'loyalty-point-sales': [
    { key: 'at', label: tx('Zaman'), cell: (r) => when(pick(r, 'createdAt', 'date')), csv: (r) => str(pick(r, 'createdAt', 'date')) },
    { key: 'ticket', label: tx('Fiş'), cell: (r) => <TicketLink r={r} />, csv: (r) => str(r.ticketNumber) },
    { key: 'item', label: tx('Ürün'), cell: (r) => sub(str(r.name) ?? '–', str(r.categoryName)), csv: (r) => str(r.name) },
    { key: 'qty', label: tx('Adet'), align: 'right', cell: (r) => (num(r.quantity) ?? 0).toLocaleString(currentLocale()), csv: (r) => num(r.quantity) },
    { key: 'points', label: tx('Puan'), align: 'right', cell: (r) => (num(r.points) ?? 0).toLocaleString(currentLocale()), csv: (r) => num(r.points) },
    { key: 'discount', label: tx('Puan indirimi'), align: 'right', cell: (r) => money(r.discount), csv: (r) => tlOf(r.discount) },
    { key: 'value', label: tx('Kalem tutarı'), align: 'right', cell: (r) => money(r.amount), csv: (r) => tlOf(r.amount) },
  ],
  'staff-consumption': [
    { key: 'label', label: tx('Kırılım'), cell: (r) => str(r.label) ?? '–', csv: (r) => str(r.label) },
    { key: 'tickets', label: tx('Adisyon'), align: 'right', cell: (r) => String(num(r.ticketCount) ?? '–'), csv: (r) => num(r.ticketCount) },
    { key: 'qty', label: tx('Adet'), align: 'right', cell: (r) => (num(r.quantity) ?? 0).toLocaleString(currentLocale()), csv: (r) => num(r.quantity) },
    { key: 'points', label: tx('Puan'), align: 'right', cell: (r) => (num(r.points) ?? 0).toLocaleString(currentLocale()), csv: (r) => num(r.points) },
    { key: 'value', label: tx('Liste değeri'), align: 'right', cell: (r) => money(r.listValue), csv: (r) => tlOf(r.listValue) },
    { key: 'cost', label: tx('Maliyet'), align: 'right', cell: (r) => sub(money(r.cost), r.costIncomplete ? translate('eksik reçete') : null), csv: (r) => tlOf(r.cost) },
  ],
  'loyalty-products': [
    { key: 'item', label: tx('Ürün'), cell: (r) => str(r.name) ?? '–', csv: (r) => str(r.name) },
    { key: 'cat', label: tx('Kategori'), cell: (r) => str(r.categoryName) ?? '–', csv: (r) => str(r.categoryName) },
    { key: 'qty', label: tx('Adet'), align: 'right', cell: (r) => (num(r.quantity) ?? 0).toLocaleString(currentLocale()), csv: (r) => num(r.quantity) },
    { key: 'tickets', label: tx('Adisyon'), align: 'right', cell: (r) => String(num(r.ticketCount) ?? '–'), csv: (r) => num(r.ticketCount) },
    { key: 'rev', label: tx('Ürün cirosu'), align: 'right', cell: (r) => money(r.productRevenue), csv: (r) => tlOf(r.productRevenue) },
    { key: 'ratio', label: tx('İndirim / ciro'), align: 'right', cell: (r) => (num(r.ratio) === null ? '–' : `%${num(r.ratio)!.toLocaleString(currentLocale(), { maximumFractionDigits: 1 })}`), csv: (r) => num(r.ratio) },
    { key: 'discount', label: tx('Toplam indirim'), align: 'right', cell: (r) => money(r.discount), csv: (r) => tlOf(r.discount) },
  ],
  accounts: [
    {
      key: 'party',
      label: tx('Müşteri'),
      cell: (r) => {
        const id = str(r.partyId);
        const name = str(r.name) ?? '–';
        return sub(id ? <Link component={RouterLink} to={`/panel/finans/cariler/${id}`}>{name}</Link> : name, str(r.phone));
      },
      csv: (r) => str(r.name),
    },
    {
      key: 'limit',
      label: tx('Limit'),
      cell: (r) => sub(r.allowNegative === false ? translate('Eksi bakiye yok') : num(r.creditLimit) !== null ? fmtMoney(num(r.creditLimit)!) : translate('Sınırsız'), num(r.remainingLimit) !== null ? translate('Kalan {tutar}', { tutar: fmtMoney(num(r.remainingLimit)!) }) : null),
      csv: (r) => (r.allowNegative === false ? 0 : tlOf(r.creditLimit)),
    },
    { key: 'last', label: tx('Son hareket'), cell: (r) => when(r.lastEntryAt), csv: (r) => str(r.lastEntryAt) },
    { key: 'overdue', label: tx('Vade'), cell: (r) => (r.overdue ? <StatusBadge status="critical" label={num(r.overdueAmount) ? translate('Geçti: {tutar}', { tutar: fmtMoney(num(r.overdueAmount)!) }) : translate('Vadesi geçti')} /> : '–'), csv: (r) => tlOf(r.overdueAmount) },
    { key: 'balance', label: tx('Bakiye'), align: 'right', cell: (r) => money(r.balance), csv: (r) => tlOf(r.balance) },
  ],
};

function ageText(sec: number) {
  if (sec < 60) return translate('{n} sn', { n: sec });
  if (sec < 3600) return translate('{n} dk', { n: Math.floor(sec / 60) });
  return translate('{sa} sa {dk} dk', { sa: Math.floor(sec / 3600), dk: Math.floor((sec % 3600) / 60) });
}

const EMPTY_TEXT: Record<ReportTab, string> = {
  payments: tx('Bu aralıkta süzgece uyan ödeme yok.'),
  tips: tx('Bu aralıkta bahşiş alınmadı.'),
  refunds: tx('Bu aralıkta iade yok.'),
  unpaid: tx('Bu aralıkta ödenmez ile kapanan adisyon yok.'),
  pending: tx('Bekleyen kart ödemesi yok.'),
  'cash-diffs': tx('Bu aralıkta kasa farkı yok: çevrimdışı alınan bütün nakit adisyonlara işlendi.'),
  'loyalty-cards': tx('Bu süzgeçlere uyan sadakat kartı yok.'),
  'loyalty-activity': tx('Bu süzgeçlere uyan sadakat hareketi yok.'),
  'loyalty-tickets': tx('Bu aralıkta müşteri sadakat indirimi yok.'),
  'point-sales': tx('Bu aralıkta puanla satış yok.'),
  'loyalty-point-sales': tx('Bu aralıkta sadakat puanıyla ödenen fiş yok.'),
  'staff-consumption': tx('Bu aralıkta personel tüketimi yok.'),
  'loyalty-products': tx('Bu aralıkta sadakat indirimi alan ürün yok.'),
  accounts: tx('Cari hesabı açık müşteri yok.'),
  'daily-methods': tx('Bu aralıkta kapanmış adisyon yok. Açık adisyonlar kapanınca iş gününe yazılır.'),
  'sold-lines': tx('Bu aralıkta süzgeçlere uyan kalem yok.'),
  'mismatch-count': tx('Bu aralıkta tutarı hatalı adisyon yok: kapanan her adisyonda başarılı ödemeler toplamı tutuyor.'),
};

interface ReportBranch {
  id: string;
  name: string;
  businessId: string;
  businessName: string;
}

export function PosPaymentReportsPage() {
  const { api, accountId } = useSession();
  const { data: access } = useAccess();
  const activityAllowed = moduleOn(access, 'LOYALTY') && canAny(access, ['LOYALTY_MANAGE']);
  const [params, setParams] = useSearchParams();
  const f = useMemo(() => parseReportFilters(params), [params]);
  const branches = useQuery({ queryKey: ['pos-report-branches', accountId], queryFn: () => api.get<ReportBranch[]>('/me/branches?permission=SALES_VIEW'), enabled: !!accountId });
  const businesses = useMemo(() => {
    const m = new Map<string, string>();
    for (const b of branches.data ?? []) if (!m.has(b.businessId)) m.set(b.businessId, b.businessName);
    return [...m].map(([id, name]) => ({ id, name }));
  }, [branches.data]);
  const branch = branches.data?.find((b) => b.id === f.branchId);
  const [pickedBusiness, setPickedBusiness] = useState('');
  const [matching, setMatching] = useState<Row | null>(null);
  const [reviewing, setReviewing] = useState<Row | null>(null);
  const businessId = branch?.businessId ?? (businesses.some((b) => b.id === pickedBusiness) ? pickedBusiness : businesses[0]?.id);
  const tooLong = f.tab === 'staff-consumption' && Date.parse(f.to) - Date.parse(f.from) >= 365 * 86_400_000;
  const rangeOk = f.from <= f.to && !tooLong;
  // Telefon tarayıcı geçmişine yazılmasın.
  const [activitySearch, setActivitySearch] = useState('');
  const [emailSearch, setEmailSearch] = useState('');
  const path = reportPath(f, businessId, f.tab === 'loyalty-cards' ? { q:emailSearch } : f.tab === 'loyalty-activity' ? { q: activitySearch } : {});
  const report = useReport(path, !!businessId && rangeOk);
  const menu = usePosMenu(f.tab === 'loyalty-products' || f.tab === 'loyalty-point-sales' ? businessId : undefined);

  const update = (patch: Partial<ReportFilters>) => {
    const next = { ...f, ...patch };
    if (!('page' in patch)) next.page = 1;
    setParams(reportSearch(next), { replace: true });
  };

  useEffect(() => {
    document.getElementById('pr-tab-' + f.tab)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [f.tab, businesses.length]);

  if (branches.isPending) return <Loading />;
  if (branches.isError) return <ErrorAlert error={branches.error} />;

  const rows = reportRows(report.data);
  const count = report.data?.count ?? report.data?.total ?? rows.length;
  // Günlük hesap bütün günleri tek tabloda gösterir (en çok 366 satır).
  const pages = f.tab === 'daily-methods' ? 1 : Math.max(1, Math.ceil(count / REPORT_PAGE_SIZE));
  const offset = (Math.min(f.page, pages) - 1) * REPORT_PAGE_SIZE;
  const visibleRows = isPaged(f.tab) || f.tab === 'daily-methods' ? rows : rows.slice(offset, offset + REPORT_PAGE_SIZE);
  const cols = COLUMNS[f.tab];
  const label = translate(REPORT_TABS.find((t) => t.value === f.tab)!.label);
  // POS-10b: "sonra eşle" kart ödemesi varsa satırda "Eşle".
  const matchable = f.tab === 'payments' && rows.some((r) => r.matchStatus === 'UNMATCHED');
  // Tutar hatalı: işaretleme yetkisi (şubede FINANCE_MANAGE ya da POS_APPROVE) varsa satırda "İşaretle".
  const reviewable = f.tab === 'mismatch-count' && !!report.data?.canReview;

  return (
    <>
      <PageHeader title={translate('Ödeme raporları')} subtitle={translate('Satış ekranı ödemeleri ve adisyon denetimi: günlük hesap, satılan ürünler, tutar hatalı adisyonlar, durum, bahşiş, iade, ödenmez, bekleyen kart ödemeleri, çevrimdışı kasa farkları, puanla satışlar, personel tüketimi, sadakat indirimi ve cari bakiyeler.')} />
      {businesses.length === 0 ? (
        <Alert severity="info">{translate('Satışlarını görebileceğiniz bir şube yok.')}</Alert>
      ) : (
        <>
          <Tabs data-tour="c-odeme-rapor-sekme" value={f.tab} onChange={(_, v: ReportTab) => update({ tab: v, q: '', verified:'', campaign:'', state: '', method: '', bank: '', source: '', removed: '', groupBy: '', categoryId: '', overdue: false, offline: '', match: '', side: '', tolerance: '', review: '', treat: '', voided: '', waste: '', discounted: '', staff: '', removedBy: '' })} variant="scrollable" allowScrollButtonsMobile aria-label={translate('Ödeme raporları')} sx={{ mb: 2, borderBottom: 1, borderColor: 'divider' }}>
            {REPORT_TABS.filter(t => !['loyalty-cards','loyalty-activity'].includes(t.value) || activityAllowed || f.tab === t.value).map((t) => (
              <Tab key={t.value} value={t.value} label={translate(t.label)} id={`pr-tab-${t.value}`} aria-controls="pr-panel" />
            ))}
          </Tabs>
          <FilterRow direction="row" spacing={1.5} sx={{ mb: 2, '& > *': { flex: '1 1 180px', maxWidth: { sm: 260 } } }} flexWrap="wrap" useFlexGap alignItems="center" role="group" aria-label={translate('Süzgeçler')} data-tour="c-odeme-rapor-suzgec">
            {businesses.length > 1 && !f.branchId && (
              <TextField select size="small" label={translate('İşletme')} value={businessId ?? ''} onChange={(e) => setPickedBusiness(e.target.value)} sx={{ minWidth: 200 }}>
                {businesses.map((b) => (
                  <MenuItem key={b.id} value={b.id}>
                    {b.name}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField select size="small" label={translate('Şube')} value={f.branchId} onChange={(e) => update({ branchId: e.target.value })} sx={{ minWidth: 200 }}>
              <MenuItem value="">{translate('Bütün şubeler')}</MenuItem>
              {(branches.data ?? []).map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {businesses.length > 1 ? `${b.businessName} · ${b.name}` : b.name}
                </MenuItem>
              ))}
            </TextField>
            {f.tab !== 'pending' && f.tab !== 'accounts' && f.tab !== 'loyalty-cards' && (
              <>
                <TextField size="small" type="date" label={translate('Başlangıç')} value={f.from} onChange={(e) => e.target.value && update({ from: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} />
                <TextField size="small" type="date" label={translate('Bitiş')} value={f.to} onChange={(e) => e.target.value && update({ to: e.target.value })} slotProps={{ inputLabel: { shrink: true } }} error={!rangeOk} />
              </>
            )}
            {f.tab === 'loyalty-cards' && <>
              <TextField size="small" label={translate('Ad, kart veya izinli e-posta')} value={emailSearch} onChange={e => { setEmailSearch(e.target.value); update({ page:1 }); }}/>
              {(['verified','campaign'] as const).map(key => <TextField key={key} select size="small"
                label={key === 'verified' ? translate('E-posta doğrulaması') : translate('Kampanya izni')} value={f[key] ?? ''} onChange={e => update({ [key]:e.target.value })}>
                <MenuItem value="">{translate('Tümü')}</MenuItem>
                {Object.entries(consentLabels).map(([value,label]) => <MenuItem key={value} value={value}>{translate(label)}</MenuItem>)}
              </TextField>)}
            </>}
            {f.tab === 'loyalty-activity' && <>
              <TextField size="small" label={translate('Müşteri adı veya telefon')} value={activitySearch} onChange={e => { setActivitySearch(e.target.value); update({ page: 1 }); }}/>
              <TextField select size="small" label={translate('Hareket durumu')} value={f.state} onChange={e => update({ state:e.target.value })}>
                <MenuItem value="">{translate('Tümü')}</MenuItem>
                {Object.entries(activityStatus).map(([key,label]) => <MenuItem key={key} value={key}>{translate(label)}</MenuItem>)}
              </TextField>
            </>}
            {f.tab === 'loyalty-tickets' && <TextField size="small" label={translate('Müşteri veya adisyon no')} value={f.q ?? ''} onChange={e => update({ q: e.target.value })} />}
            {f.tab === 'staff-consumption' && <Button component={RouterLink} to={`/panel/satis-raporlari/treats?from=${f.from}&to=${f.to}&branchId=${f.branchId}`}>{translate('İkramlar')}</Button>}
            {f.tab === 'payments' && canAny(access, ['SALES_VIEW']) && report.data?.scopeLabel && !report.isError && (
              <CsvButton key={path} path={reportPdfPath(f, businessId)} name="pos-odemeler" disabled={!businessId || !rangeOk || !count} pdf />
            )}
            {f.tab === 'payments' && <CsvButton path={reportPath(f, businessId, { format: 'xlsx' }, false)} name="pos-odemeler" disabled={!businessId || !rangeOk} xlsx />}
            {f.tab === 'daily-methods' && <CsvButton path={reportPath(f, businessId, { format: 'xlsx' }, false)} name={`gunluk-hesap-${f.from}_${f.to}`} disabled={!businessId || !rangeOk} xlsx />}
            {f.tab === 'daily-methods' && <CsvButton path={reportPdfPath(f, businessId)} name={`gunluk-hesap-${f.from}_${f.to}`} disabled={!businessId || !rangeOk} pdf />}
            {f.tab === 'sold-lines' && <TextField {...KEEP_VISIBLE} size="small" type="search" label={translate('Ürün ara')} placeholder={translate('Ad ya da kod')} value={f.q ?? ''} onChange={(e) => update({ q: e.target.value })} />}
            <TabFilters f={f} data={report.data} categories={(menu.data?.categories ?? []).filter((c) => !c.archived)} update={update} />
            <Box sx={{ flex: 1 }} />
            {isPaged(f.tab) || f.tab === 'daily-methods' ? (
              <CsvButton path={reportCsvPath(f, businessId)} name={`pos-${f.tab}`} disabled={!businessId || !rangeOk} />
            ) : (
              <LocalCsvButton name={`pos-${f.tab}${f.tab === 'accounts' ? '' : `-${f.from}_${f.to}`}`} cols={COLUMNS[f.tab]} rows={reportRows(report.data)} />
            )}
          </FilterRow>
          {!rangeOk && <Alert severity="warning" sx={{ mb: 2 }}>{tooLong ? translate('Personel tüketimi en fazla 365 gün olabilir.') : translate('Başlangıç bitişten sonra olamaz.')}</Alert>}
          <Box role="tabpanel" id="pr-panel" aria-labelledby={`pr-tab-${f.tab}`} data-tour="c-odeme-rapor-sonuc">
            {f.tab === 'loyalty-cards' && <Typography variant="body2" sx={{ mb:1 }}>{translate('Yalnızca doğrulanmış ve kampanya izni bulunan adresler gösterilir. Şube seçimi o şubede hareketi olan kartları getirir.')}</Typography>}
            <Totals tab={f.tab} data={report.data} />
            {f.tab === 'tips' && report.data?.rates && <TipRates rates={report.data.rates} canEdit={canAny(access, ['POS_MANAGE'])} />}
            <ErrorAlert error={report.error} />
            {report.isPending && rangeOk ? (
              <Loading label={translate('Rapor yükleniyor')} />
            ) : !report.error && rows.length === 0 ? (
              <EmptyState title={translate('{label}: kayıt yok', { label })} text={EMPTY_TEXT[f.tab] ? translate(EMPTY_TEXT[f.tab]!) : undefined} />
            ) : rows.length > 0 && f.tab === 'daily-methods' ? (
              <DailyMethodsTable rows={rows} methods={report.data?.methods ?? []} totals={(report.data?.totals ?? {}) as Record<string, unknown>} branchId={f.branchId} />
            ) : rows.length > 0 ? (
              <SectionCard padding={0}>
                <StackedTable>
                  <Table size="small" aria-label={label} sx={{ "& td, & th": { whiteSpace: "nowrap" } }}>
                    <TableHead>
                      <TableRow>
                        {cols.map((c) => (
                          <TableCell key={c.key} align={c.align}>
                            {translate(c.label)}
                          </TableCell>
                        ))}
                        {(matchable || reviewable) && <TableCell>{translate('İşlem|eylem')}</TableCell>}
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {visibleRows.map((r, i) => (
                        <TableRow key={String(r.id ?? i)} sx={r.deleted || (reviewable && r.review && !(r.review as MismatchReview).stale) ? { opacity: 0.65 } : undefined}>
                          {cols.map((c) => (
                            <TableCell key={c.key} align={c.align} sx={c.align === 'right' ? numeric : undefined}>
                              {c.cell(r)}
                            </TableCell>
                          ))}
                          {matchable && (
                            <TableCell>
                              {r.matchStatus === 'UNMATCHED' && !r.deleted ? (
                                <Button size="small" variant="outlined" onClick={() => setMatching(r)} aria-label={translate('Kart ödemesini eşle: fiş {fis} {tutar}', { fis: String(r.ticketNumber ?? ''), tutar: money(r.amount) })}>
                                  {translate('Eşle')}
                                </Button>
                              ) : null}
                            </TableCell>
                          )}
                          {reviewable && (
                            <TableCell>
                              <Button size="small" variant="outlined" onClick={() => setReviewing(r)} aria-label={(r.review ? translate('Fiş {fis} için işaret: değiştir', { fis: String(r.ticketNumber ?? '') }) : translate('Fiş {fis} için işaret: işaretle', { fis: String(r.ticketNumber ?? '') }))}>
                                {r.review ? translate('Değiştir') : translate('İşaretle')}
                              </Button>
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </StackedTable>
              </SectionCard>
            ) : null}
            {pages > 1 && (
              <Stack direction="row" justifyContent="center" sx={{ mt: 2 }}>
                <Pagination count={pages} page={Math.min(f.page, pages)} onChange={(_, p) => update({ page: p })} aria-label={translate('Sayfalar')} />
              </Stack>
            )}
          </Box>
          {matching && <MatchDialog row={matching} onClose={() => setMatching(null)} />}
          {reviewing && <ReviewDialog row={reviewing} onClose={() => setReviewing(null)} />}
        </>
      )}
    </>
  );
}

function TabFilters({ f, data, categories, update }: { f: ReportFilters; data: ReportPage | undefined; categories: { id: string; name: string }[]; update(p: Partial<ReportFilters>): void }) {
  const o = data?.options;
  if (f.tab === 'payments') {
    const statuses = o?.statuses ?? (Object.keys(PAYMENT_STATUS_TEXT) as (keyof typeof PAYMENT_STATUS_TEXT)[]).map((k) => ({ key: k, label: translate(PAYMENT_STATUS_TEXT[k].label) }));
    return (
      <>
        <TextField select size="small" label={translate('Durum')} value={f.state} onChange={(e) => update({ state: e.target.value })} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          {statuses.map((s) => (
            <MenuItem key={s.key} value={s.key}>
              {s.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={translate('Ödeme yöntemi')} value={f.method} onChange={(e) => update({ method: e.target.value })} sx={{ minWidth: 180 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          {f.method && !o?.methods?.some((m) => m.id === f.method) && <MenuItem value={f.method}>{translate('Seçili yöntem')}</MenuItem>}
          {(o?.methods ?? [])
            .filter((m) => m.id)
            .map((m) => (
              <MenuItem key={m.id!} value={m.id!}>
                {m.name}
              </MenuItem>
            ))}
        </TextField>
        <TextField select size="small" label={translate('Banka')} value={f.bank} onChange={(e) => update({ bank: e.target.value })} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          {f.bank && !o?.banks?.includes(f.bank) && <MenuItem value={f.bank}>{f.bank}</MenuItem>}
          {(o?.banks ?? []).map((b) => (
            <MenuItem key={b} value={b}>
              {b}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={translate('Kaynak')} value={f.source} onChange={(e) => update({ source: e.target.value })} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          {f.source && !o?.sources?.some((s) => s.key === f.source) && <MenuItem value={f.source}>{f.source}</MenuItem>}
          {(o?.sources ?? []).map((s) => (
            <MenuItem key={s.key} value={s.key}>
              {s.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={translate('Silinmiş')} value={f.removed} onChange={(e) => update({ removed: e.target.value })} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Gösterme')}</MenuItem>
          <MenuItem value="include">{translate('Silinenler dahil')}</MenuItem>
          <MenuItem value="only">{translate('Yalnız silinenler')}</MenuItem>
        </TextField>
        <TextField select size="small" label={translate('Çevrimdışı')} value={f.offline} onChange={(e) => update({ offline: e.target.value })} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          <MenuItem value="only">{translate('Yalnız çevrimdışı alınanlar')}</MenuItem>
          <MenuItem value="exclude">{translate('Çevrimdışı alınanlar hariç')}</MenuItem>
        </TextField>
        <TextField select size="small" label={translate('Kart eşleme')} value={f.match} onChange={(e) => update({ match: e.target.value })} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          {Object.entries(MATCH_TEXT).map(([k, v]) => (
            <MenuItem key={k} value={k}>
              {translate(v.label)}
            </MenuItem>
          ))}
        </TextField>
      </>
    );
  }
  if (f.tab === 'staff-consumption')
    return (
      <TextField select size="small" label={translate('Kırılım')} value={f.groupBy || 'STAFF'} onChange={(e) => update({ groupBy: e.target.value === 'STAFF' ? '' : e.target.value })} sx={{ minWidth: 160 }}>
        <MenuItem value="STAFF">{translate('Personel')}</MenuItem>
        <MenuItem value="ITEM">{translate('Ürün')}</MenuItem>
        <MenuItem value="DAY">{translate('Gün')}</MenuItem>
      </TextField>
    );
  if (f.tab === 'loyalty-products' || f.tab === 'loyalty-point-sales')
    return (
      <TextField select size="small" label={translate('Kategori')} value={f.categoryId} onChange={(e) => update({ categoryId: e.target.value })} sx={{ minWidth: 180 }}>
        <MenuItem value="">{translate('Hepsi')}</MenuItem>
        {categories.map((c) => (
          <MenuItem key={c.id} value={c.id}>
            {c.name}
          </MenuItem>
        ))}
      </TextField>
    );
  if (f.tab === 'sold-lines')
    return (
      <>
        {LINE_FLAG_FILTERS.map((x) => (
          <TextField key={x.key} select size="small" label={translate(x.label)} value={f[x.key]} onChange={(e) => update({ [x.key]: e.target.value })} sx={{ minWidth: 140 }}>
            <MenuItem value="">{translate('Hepsi')}</MenuItem>
            <MenuItem value="yes">{translate('Evet')}</MenuItem>
            <MenuItem value="no">{translate('Hayır')}</MenuItem>
          </TextField>
        ))}
        <TextField select size="small" label={translate('Ekleyen personel')} value={f.staff} onChange={(e) => update({ staff: e.target.value })} sx={{ minWidth: 170 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          {f.staff && !o?.staff?.includes(f.staff) && <MenuItem value={f.staff}>{f.staff}</MenuItem>}
          {(o?.staff ?? []).map((n) => (
            <MenuItem key={n} value={n}>
              {n}
            </MenuItem>
          ))}
        </TextField>
        <TextField select size="small" label={translate('Silen personel')} value={f.removedBy} onChange={(e) => update({ removedBy: e.target.value })} sx={{ minWidth: 170 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          {f.removedBy && !o?.removers?.includes(f.removedBy) && <MenuItem value={f.removedBy}>{f.removedBy}</MenuItem>}
          {(o?.removers ?? []).map((n) => (
            <MenuItem key={n} value={n}>
              {n}
            </MenuItem>
          ))}
        </TextField>
      </>
    );
  if (f.tab === 'mismatch-count')
    return (
      <>
        <TextField select size="small" label={translate('Tür')} value={f.side} onChange={(e) => update({ side: e.target.value })} sx={{ minWidth: 160 }}>
          <MenuItem value="">{translate('Hepsi')}</MenuItem>
          <MenuItem value="over">{translate('Fazla ödenmiş')}</MenuItem>
          <MenuItem value="under">{translate('Eksik ödenmiş')}</MenuItem>
        </TextField>
        <TextField select size="small" label={translate('İşaret')} value={f.review} onChange={(e) => update({ review: e.target.value })} sx={{ minWidth: 180 }} helperText={f.review ? undefined : translate('İşaretliler gizli')}>
          <MenuItem value="">{translate('Bekleyenler')}</MenuItem>
          <MenuItem value="marked">{translate('İşaretliler')}</MenuItem>
          <MenuItem value="all">{translate('Hepsi')}</MenuItem>
        </TextField>
        <TextField select size="small" label={translate('Yok sayılan fark')} value={f.tolerance} onChange={(e) => update({ tolerance: e.target.value })} sx={{ minWidth: 160 }}>
          {MISMATCH_TOLERANCES.map((t) => (
            <MenuItem key={t.value || 'all'} value={t.value}>
              {translate(t.label)}
            </MenuItem>
          ))}
        </TextField>
      </>
    );
  if (f.tab === 'accounts') return <FormControlLabel control={<Switch checked={f.overdue} onChange={(e) => update({ overdue: e.target.checked })} />} label={translate('Yalnız vadesi geçenler')} />;
  return null;
}

/** Sekmenin özet satırı (sunucunun `totals` alanından). */
function Totals({ tab, data }: { tab: ReportTab; data: ReportPage | undefined }) {
  const t = data?.totals as Record<string, unknown> | undefined;
  if (!t) return null;
  const items: [string, string][] = [];
  if (tab === 'cash-diffs') {
    const lbl: Record<string, string> = { KEPT: translate('Kasada fazla'), REFUNDED: translate('Müşteriye iade') };
    for (const [k, v] of Object.entries(t)) {
      const x = v as { count?: number; amount?: number };
      if (x && typeof x === 'object') items.push([lbl[k] ?? k, translate('{n} kayıt · {tutar}', { n: x.count ?? 0, tutar: fmtMoney(x.amount ?? 0) })]);
    }
  } else if (tab === 'payments') {
    const success = t.SUCCESS as { count?: number; amount?: number } | undefined;
    if (success?.count && success.count > 0 && typeof success.amount === 'number') {
      items.push([translate('Ortalama başarılı ödeme (bahşiş hariç)'), fmtMoney(Math.round(success.amount / success.count))]);
    }
    for (const [k, v] of Object.entries(t)) {
      const x = v as { count?: number; amount?: number; tip?: number };
      if (x && typeof x === 'object') items.push([translate(PAYMENT_STATUS_TEXT[k as keyof typeof PAYMENT_STATUS_TEXT]?.label ?? k), translate('{n} ödeme · {tutar}{bahsis}', { n: x.count ?? 0, tutar: fmtMoney(x.amount ?? 0), bahsis: x.tip ? translate(' + {tutar} bahşiş', { tutar: fmtMoney(x.tip) }) : '' })]);
    }
  } else if (tab === 'sold-lines') {
    const part = (k: string, label: string) => {
      const x = t[k] as { count?: number; amount?: number } | undefined;
      if (x && typeof x === 'object') items.push([label, translate('{n} kalem · {tutar}', { n: x.count ?? 0, tutar: fmtMoney(x.amount ?? 0) })]);
    };
    if (num(t.count) !== null) items.push([translate('Kalem|belge'), num(t.count)!.toLocaleString(currentLocale())]);
    if (num(t.quantity) !== null) items.push([translate('Adet'), num(t.quantity)!.toLocaleString(currentLocale())]);
    if (num(t.amount) !== null) items.push([translate('Tutar (indirim öncesi)'), fmtMoney(num(t.amount)!)]);
    part('treat', translate('İkram'));
    part('voided', translate('İptal edilen'));
    part('waste', translate('Atık'));
  } else if (tab === 'mismatch-count') {
    const over = t.over as { count?: number; amount?: number } | undefined;
    const under = t.under as { count?: number; amount?: number } | undefined;
    if (over) items.push([translate('Fazla ödenmiş'), translate('{n} adisyon · {tutar}', { n: over.count ?? 0, tutar: fmtMoney(over.amount ?? 0) })]);
    if (under) items.push([translate('Eksik ödenmiş'), translate('{n} adisyon · {tutar}', { n: under.count ?? 0, tutar: fmtMoney(under.amount ?? 0) })]);
    if (typeof data?.checked === 'number') items.push([translate('Denetlenen kapanmış adisyon'), data.checked.toLocaleString(currentLocale())]);
    const rv = data?.reviews;
    if (rv) {
      items.push([translate('Bekleyen'), rv.open.toLocaleString(currentLocale())]);
      if (rv.marked) items.push([translate('İşaretli'), translate('{reviewed} incelendi · {reconciled} uzlaştırıldı', { reviewed: rv.reviewed, reconciled: rv.reconciled })]);
      if (rv.stale) items.push([translate('İşaretten sonra tutarı değişen'), translate('{n} (yeniden bekliyor)', { n: rv.stale })]);
    }
  } else if (tab === 'daily-methods') {
    const m = (k: string, label: string) => num(t[k]) !== null && items.push([label, fmtMoney(num(t[k])!)]);
    if (num(t.ticketCount) !== null) items.push([translate('Kapanan adisyon'), num(t.ticketCount)!.toLocaleString(currentLocale())]);
    m('sales', translate('Satış'));
    m('collected', translate('Tahsilat'));
    m('tax', translate('KDV'));
    m('net', translate('KDV hariç'));
    if (num(data?.openTickets)) items.push([translate('Şu an açık adisyon'), translate('{n} (kapanınca iş gününe yazılır)', { n: num(data?.openTickets) ?? 0 })]);
  } else {
    const m = (k: string, label: string) => num(t[k]) !== null && items.push([label, fmtMoney(num(t[k])!)]);
    if (tab !== 'point-sales' && tab !== 'staff-consumption') m('amount', translate('Toplam'));
    m('tip', translate('Toplam bahşiş'));
    m('cashPayout', translate('Kasadan nakit ödenecek'));
    if (num(t.points) !== null) items.push([translate('Toplam puan'), num(t.points)!.toLocaleString(currentLocale())]);
    m('listValue', translate('Liste değeri'));
    m('cost', translate('Maliyet'));
    m('discount', translate('Toplam indirim'));
    m('refunded', translate('İade'));
    m('netDiscount', translate('Net sadakat indirimi'));
    m('productRevenue', translate('Ürün cirosu'));
    m('debt', translate('Toplam borç'));
    m('credit', translate('Toplam alacak'));
    if (num(t.overdueCount)) items.push([translate('Vadesi geçen'), translate('{n} müşteri · {tutar}', { n: num(t.overdueCount) ?? 0, tutar: fmtMoney(num(t.overdueAmount) ?? 0) })]);
  }
  const rule = tab === 'tips' ? data?.rules?.map((r) => r.label).join(', ') : null;
  const note = typeof data?.note === 'string' ? data.note : null;
  if (!items.length && !rule && !note) return null;
  return (
    <Stack direction="row" spacing={2} flexWrap="wrap" useFlexGap sx={{ mb: 1.5 }} aria-label={translate('Özet')} role="group">
      {items.map(([k, v]) => (
        <Typography key={k} variant="body2">
          <Box component="span" sx={{ color: 'text.secondary' }}>
            {k}:
          </Box>{' '}
          <b style={numeric}>{v}</b>
        </Typography>
      ))}
      {rule && (
        <Typography variant="body2" color="text.secondary">
          {translate('Bahşiş dağıtımı:')}{' '}{rule}
        </Typography>
      )}
      {note && (
        <Typography variant="body2" color="text.secondary">
          {note}
        </Typography>
      )}
    </Stack>
  );
}

function CsvButton({ path, name, disabled, xlsx, pdf }: { xlsx?: boolean; pdf?: boolean; path: string; name: string; disabled?: boolean }) {
  const { api } = useSession();
  const active = useRef(false);
  useEffect(() => {
    active.current = !disabled;
    return () => { active.current = false; };
  }, [path, disabled]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  return (
    <Box>
      <Button
        size="small"
        variant="outlined"
        startIcon={pdf ? <PictureAsPdfIcon /> : <DownloadIcon />}
        disabled={busy || disabled}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const file = await api.download(path, `${name}.${pdf ? 'pdf' : xlsx ? 'xlsx' : 'csv'}`);
            if (active.current) saveBlob(file.blob, file.filename);
          } catch (e) {
            setError(e);
          } finally {
            setBusy(false);
          }
        }}
      >
        {busy ? translate('Hazırlanıyor…') : pdf ? translate('PDF indir') : xlsx ? translate('XLSX indir') : translate('CSV indir')}
      </Button>
      {!!error && (
        <Box sx={{ mt: 1 }}>
          <ErrorAlert error={error} />
        </Box>
      )}
    </Box>
  );
}

/** Sayfasız raporların CSV'si: ekrandaki satırlardan. */
function LocalCsvButton({ name, cols, rows }: { name: string; cols: Col[]; rows: Row[] }) {
  const usable = cols.filter((c) => c.csv);
  return (
    <Button
      size="small"
      variant="outlined"
      startIcon={<DownloadIcon />}
      disabled={!rows.length}
      onClick={() => saveBlob(new Blob([toCsv(usable.map((c) => translate(c.label)), rows.map((r) => usable.map((c) => c.csv!(r))))], { type: 'text/csv;charset=utf-8' }), `${name}.csv`)}
    >
      {translate('CSV indir')}
    </Button>
  );
}

/**
 * POS-10b: "sonra eşle" kart ödemesini bağımsız cihazın gün sonu kaydıyla
 * eşler. "Cihazda bulunamadı" ödemeyi silmez; durum raporda kalır, düzeltme
 * (iade / ödeme silme) adisyondan yapılır.
 */
function MatchDialog({ row, onClose }: { row: Row; onClose(): void }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const [result, setResult] = useState<'MATCHED' | 'NOT_FOUND'>('MATCHED');
  const [last4, setLast4] = useState('');
  const [auth, setAuth] = useState('');
  const [note, setNote] = useState('');
  const last4Bad = last4 !== '' && !/^\d{4}$/.test(last4);
  const save = useMutation({
    mutationFn: () =>
      api.post(`/pos-admin/tickets/${encodeURIComponent(String(row.ticketId))}/payments/${encodeURIComponent(String(row.id))}/match`, {
        result,
        ...(result === 'MATCHED' && last4 ? { cardLast4: last4 } : {}),
        ...(result === 'MATCHED' && auth.trim() ? { authCode: auth.trim() } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['pos-report'] });
      onClose();
    },
  });
  const needNote = result === 'NOT_FOUND' && !note.trim();
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="xs" aria-labelledby="match-title">
      <DialogTitle id="match-title">{translate('Kart ödemesini eşle')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 1.5 }}>
          {translate('Fiş #')}{String(row.ticketNumber ?? '–')} · {str(row.methodName) ?? translate('Kart')} <b style={numeric}>{money(row.amount)}</b>
          {str(row.clientAt) ? ' · ' + translate('cihazda {tarih}', { tarih: fmtDateTime(String(row.clientAt)) }) : ''}
        </Typography>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
          {translate('Bağlantı yokken kart bağımsız ödeme cihazından çekildi. Cihazın gün sonu raporunda bu tutarı bulun.')}
        </Typography>
        <RadioGroup value={result} onChange={(e) => setResult(e.target.value as 'MATCHED' | 'NOT_FOUND')} aria-label={translate('Eşleme sonucu')}>
          <FormControlLabel value="MATCHED" control={<Radio />} label={translate('Cihaz raporunda var (eşlendi)')} />
          <FormControlLabel value="NOT_FOUND" control={<Radio />} label={translate('Cihaz raporunda yok')} />
        </RadioGroup>
        {result === 'MATCHED' ? (
          <Stack direction="row" spacing={1.5} sx={{ mt: 1 }}>
            <TextField size="small" label={translate('Son 4 hane')} value={last4} onChange={(e) => setLast4(e.target.value.replace(/\D/g, '').slice(0, 4))} error={last4Bad} helperText={last4Bad ? translate('4 rakam') : translate('İsteğe bağlı')} slotProps={{ htmlInput: { inputMode: 'numeric' } }} />
            <TextField size="small" label={translate('Onay kodu')} value={auth} onChange={(e) => setAuth(e.target.value.slice(0, 40))} helperText={translate('İsteğe bağlı')} />
          </Stack>
        ) : (
          <Alert severity="warning" sx={{ mt: 1 }}>
            {translate('Ödeme silinmez; "Cihazda bulunamadı" olarak işaretlenir. Para alınmadıysa adisyondan ödemeyi silin ya da müşteriden yeniden tahsil edin.')}
          </Alert>
        )}
        <TextField size="small" fullWidth label={result === 'NOT_FOUND' ? translate('Açıklama (zorunlu)') : translate('Açıklama')} value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} sx={{ mt: 1.5 }} multiline minRows={2} />
        {save.error ? (
          <Box sx={{ mt: 1.5 }}>
            <ErrorAlert error={save.error} />
          </Box>
        ) : null}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{translate('Vazgeç')}</Button>
        <Button variant="contained" disabled={save.isPending || last4Bad || needNote} onClick={() => save.mutate()}>
          {translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** Hücreden iniş: o günün o yönteme süzülmüş ödeme listesi. */
function DrillCell({ day: d, methodId, branchId, amount, label }: { day: string; methodId: string | null; branchId: string; amount: number; label: string }) {
  if (!amount) return <>–</>;
  return (
    <Link component={RouterLink} to={`/panel/satis-ekrani/odeme-raporlari${paymentsDrillSearch(d, methodId, branchId)}`} aria-label={translate('{tarih} {label} ödemeleri: {tutar}', { tarih: fmtDate(d), label, tutar: fmtMoney(amount) })} underline="hover">
      {fmtMoney(amount)}
    </Link>
  );
}

/** Silinen ve atık tutarından iniş: o günün o türe süzülmüş kalem listesi. */
function LinesCell({ day: d, kind, branchId, amount, label }: { day: string; kind: 'voided' | 'waste'; branchId: string; amount: number; label: string }) {
  return (
    <Link component={RouterLink} color="inherit" to={`/panel/satis-ekrani/odeme-raporlari${linesDrillSearch(d, kind, branchId)}`} aria-label={translate('{tarih} {label} ayrıntısı: {tutar}', { tarih: fmtDate(d), label, tutar: fmtMoney(amount) })} underline="hover">
      {fmtMoney(amount)}
    </Link>
  );
}

/** Günlük hesap: satırlar iş günü, sütunlar dönemin ödeme yöntemleri; altta toplam ve yöntem payı. */
function DailyMethodsTable({ rows, methods, totals, branchId }: { rows: Row[]; methods: DailyMethodColumn[]; totals: Record<string, unknown>; branchId: string }) {
  const tail: [string, string, boolean?][] = [
    ['collected', translate('Tahsilat')],
    ['tax', translate('KDV')],
    ['net', translate('KDV hariç')],
    ['discount', translate('İndirim')],
    ['treat', translate('İkram')],
    ['serviceCharge', translate('Servis')],
    ['refunded', translate('İade'), true],
    ['voided', translate('İptal edilen kalem'), true],
    ['waste', translate('Atık'), true],
  ];
  const warn = { color: 'error.main' } as const;
  return (
    <SectionCard padding={0}>
      <StackedTable>
        <Table size="small" aria-label={translate('Günlük hesap')} sx={{ '& td, & th': { whiteSpace: 'nowrap' } }}>
          <TableHead>
            <TableRow>
              <TableCell sx={{ position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 1 }}>{translate('İş günü')}</TableCell>
              <TableCell align="right">{translate('Adisyon')}</TableCell>
              <TableCell align="right">{translate('Satış')}</TableCell>
              {methods.map((m) => (
                <TableCell key={m.key} align="right">
                  {m.name}
                  {m.unpaid && (
                    <Box component="span" sx={{ display: 'block', fontSize: 11, color: 'text.secondary' }}>
                      {translate('tahsilata girmez')}
                    </Box>
                  )}
                </TableCell>
              ))}
              {tail.map(([k, label]) => (
                <TableCell key={k} align="right">
                  {label}
                </TableCell>
              ))}
            </TableRow>
          </TableHead>
          <TableBody>
            {rows.map((r) => {
              const d = String(r.businessDate);
              const byMethod = (r.methods ?? {}) as Record<string, number>;
              return (
                <TableRow key={d} hover>
                  <TableCell component="th" scope="row" sx={{ position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 1 }}>
                    {day(d)}
                  </TableCell>
                  <TableCell align="right" sx={numeric}>
                    {String(num(r.ticketCount) ?? 0)}
                  </TableCell>
                  <TableCell align="right" sx={numeric}>
                    <DrillCell day={d} methodId={null} branchId={branchId} amount={num(r.sales) ?? 0} label={translate('bütün')} />
                  </TableCell>
                  {methods.map((m) => (
                    <TableCell key={m.key} align="right" sx={numeric}>
                      <DrillCell day={d} methodId={m.methodId} branchId={branchId} amount={byMethod[m.key] ?? 0} label={m.name} />
                    </TableCell>
                  ))}
                  {tail.map(([k, label, red]) => (
                    <TableCell key={k} align="right" sx={{ ...numeric, ...(red && num(r[k]) ? warn : {}) }}>
                      {!num(r[k]) ? '–' : k === 'voided' || k === 'waste' ? <LinesCell day={d} kind={k} branchId={branchId} amount={num(r[k])!} label={label} /> : fmtMoney(num(r[k])!)}
                    </TableCell>
                  ))}
                </TableRow>
              );
            })}
            <TableRow data-satir="toplam" sx={{ '& td, & th': { fontWeight: 700, borderTop: 2, borderColor: 'divider' } }}>
              <TableCell component="th" scope="row" sx={{ position: 'sticky', left: 0, bgcolor: 'background.paper', zIndex: 1 }}>
                {translate('Toplam')}
              </TableCell>
              <TableCell align="right" sx={numeric}>
                {String(num(totals.ticketCount) ?? 0)}
              </TableCell>
              <TableCell align="right" sx={numeric}>
                {money(totals.sales)}
              </TableCell>
              {methods.map((m) => (
                <TableCell key={m.key} align="right" sx={numeric}>
                  {fmtMoney(m.amount)}
                  {!m.unpaid && (
                    <Box component="span" sx={{ display: 'block', fontSize: 11, fontWeight: 400, color: 'text.secondary' }}>
                      %{m.share.toLocaleString(currentLocale(), { maximumFractionDigits: 1 })}
                    </Box>
                  )}
                </TableCell>
              ))}
              {tail.map(([k, , red]) => (
                <TableCell key={k} align="right" sx={{ ...numeric, ...(red && num(totals[k]) ? warn : {}) }}>
                  {num(totals[k]) ? fmtMoney(num(totals[k])!) : '–'}
                </TableCell>
              ))}
            </TableRow>
          </TableBody>
        </Table>
      </StackedTable>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', px: 2, py: 1 }}>
        {translate('Tutara dokununca o günün ödemeleri açılır. Yöntem tutarlarından iadeler düşülmüştür; ödenmez, liste değeri olarak ayrı gösterilir.')}
      </Typography>
    </SectionCard>
  );
}

/** Tutar hatalı: satırdaki işaret (geçersizleşmişse uyarıyla). */
function ReviewCell({ review }: { review: MismatchReview | null }) {
  if (!review) return <>–</>;
  const by = `${review.byName} · ${fmtDateTime(review.at)}`;
  return (
    <Box sx={{ whiteSpace: 'normal', maxWidth: 260 }}>
      <StatusBadge status={review.stale ? 'behind' : review.status === 'RECONCILED' ? 'ontrack' : 'info'} label={review.stale ? translate('{statusLabel}: tutar değişti', { statusLabel: review.statusLabel }) : review.statusLabel} />
      {review.note && (
        <Box component="span" sx={{ display: 'block', fontSize: 12, mt: 0.5 }}>
          {review.note}
        </Box>
      )}
      <Box component="span" sx={{ display: 'block', fontSize: 12, color: 'text.secondary' }}>
        {by}
      </Box>
    </Box>
  );
}

/** Tutar hatalı adisyonu "incelendi" ya da "uzlaştırıldı" olarak işaretleme. */
function ReviewDialog({ row, onClose }: { row: Row; onClose(): void }) {
  const { api } = useSession();
  const qc = useQueryClient();
  const current = (row.review as MismatchReview | null) ?? null;
  const [status, setStatus] = useState<MismatchReviewStatus>(current && !current.stale ? current.status : 'REVIEWED');
  const [note, setNote] = useState(current?.note ?? '');
  const path = mismatchReviewPath(String(row.ticketId ?? row.id));
  const done = async () => {
    await qc.invalidateQueries({ queryKey: ['pos-report'] });
    onClose();
  };
  const save = useMutation({ mutationFn: () => api.post(path, { status, note: note.trim() || undefined }), onSuccess: done });
  const clear = useMutation({ mutationFn: () => api.delete(path), onSuccess: done });
  const noteMissing = status === 'RECONCILED' && !note.trim();
  const busy = save.isPending || clear.isPending;
  const ticket = String(row.ticketNumber ?? '');
  return (
    <Dialog open onClose={busy ? undefined : onClose} fullWidth maxWidth="xs" aria-labelledby="review-title">
      <DialogTitle id="review-title">{translate('Fiş #{fis}: işaret', { fis: ticket })}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ mb: 1.5 }}>
          {translate('Toplam {toplam}, ödenen {odenen}; fark', { toplam: money(row.total), odenen: money(row.paid) })}{' '}<b style={numeric}>{money(row.diff)}</b> ({str(row.sideLabel)?.toLocaleLowerCase('tr-TR') ?? '–'}).
        </Typography>
        {current?.stale && (
          <Alert severity="warning" sx={{ mb: 1.5 }}>
            {translate('Bu adisyon {kisi} tarafından işaretlendikten sonra tutarı değişti; işaret geçerli değil. Yeniden işaretleyin.', { kisi: current.byName })}
          </Alert>
        )}
        <RadioGroup value={status} onChange={(e) => setStatus(e.target.value as MismatchReviewStatus)} aria-label={translate('İşaret')}>
          {(Object.keys(MISMATCH_REVIEW_TEXT) as MismatchReviewStatus[]).map((k) => (
            <FormControlLabel
              key={k}
              value={k}
              control={<Radio />}
              label={
                <>
                  {translate(MISMATCH_REVIEW_TEXT[k].label)}
                  <Box component="span" sx={{ display: 'block', fontSize: 12, color: 'text.secondary' }}>
                    {translate(MISMATCH_REVIEW_TEXT[k].hint)}
                  </Box>
                </>
              }
              sx={{ alignItems: 'flex-start', mb: 1, '& .MuiRadio-root': { pt: 0.25 } }}
            />
          ))}
        </RadioGroup>
        <TextField
          label={translate('Not')}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          fullWidth
          multiline
          minRows={2}
          slotProps={{ htmlInput: { maxLength: 500 } }}
          required={status === 'RECONCILED'}
          error={noteMissing}
          helperText={noteMissing ? translate('Uzlaştırmada ne yapıldığını yazın (ör. eksik tutar kasadan tamamlandı).') : translate('Ne bulduğunuzu ya da ne yaptığınızı yazın.')}
        />
        {(save.error || clear.error) && (
          <Box sx={{ mt: 1.5 }}>
            <ErrorAlert error={save.error ?? clear.error} />
          </Box>
        )}
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
          {translate('İşaretli adisyonlar listede varsayılan olarak gizlenir. Tutar sonradan değişirse işaret düşer ve adisyon yeniden bekleyenlere döner. İşlem kaydı tutulur.')}
        </Typography>
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
        {current && (
          <Button color="error" onClick={() => clear.mutate()} disabled={busy} sx={{ mr: 'auto' }}>
            {translate('İşareti kaldır')}
          </Button>
        )}
        <Button onClick={onClose} disabled={busy}>
          {translate('Vazgeç')}
        </Button>
        <Button variant="contained" onClick={() => save.mutate()} disabled={busy || noteMissing}>
          {save.isPending ? translate('Kaydediliyor…') : translate('Kaydet')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
