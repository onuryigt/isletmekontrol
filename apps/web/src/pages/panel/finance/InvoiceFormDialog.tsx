/**
 * Belge formu: gelir ve gider faturası, irsaliye (kalemli), ödeme ve tahsilat
 * (tek tutar, açık faturalarla eşleme). Toplamlar yazarken hesaplanır; kayıt
 * taslak olarak ya da doğrudan onaya gönderilerek yapılır. Taslak hiçbir
 * bakiyeyi değiştirmez.
 *
 * 55. aşama: aynı bileşen tam sayfa kipinde de çalışır (`mode="page"`).
 * Alış faturası e-Fatura XML dosyasından ya da belge okuyucuyla (fotoğraf,
 * PDF) doldurulabilir; okunan kalemler kullanıcı kaydedene kadar hiçbir
 * yere yazılmaz. Fatura satırı eşleşmeleri kalemlere kendiliğinden uygulanır.
 */
import { INVOICE_FILE_ACCEPT, INVOICE_LOCAL_ACCEPT, INVOICE_TEXT_ACCEPT } from '../../../lib/ai';
import { useSafePost } from '../../../lib/safePost';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import {
  Alert,
  Autocomplete,
  Box,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  IconButton,
  MenuItem,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { recordedCurrency } from '../../../lib/format';
import { UserError } from '../../../lib/userError';
import { useDocumentCurrency, UncertainFields } from './DocumentCurrency';
import { asksBeforeRead, InvoiceReadCard, isReaderFile, ReadCreditHelp } from './InvoiceReadCard';
import { dropRead, type FormRead, formReadPath, linkRead, PendingReads, ReadDetached, readFileOf, startRead, usePendingReads, waitRead } from './InvoiceFormReads';
import { ConfirmDialog, ErrorAlert, PageHeader } from '../../../components/common';
import { applyMultiplier, EBELGE_PATHS, type ReadDraft, type ReadResult, type ResolvedMatch, type UploadResult, useInvoiceReader } from '../../../lib/ebelge';
import { FINANCE_READERS, kurusOf, type PaymentMethodKey, shiftDay, tlInput, useFinanceCategories } from '../../../lib/finance';
import { fmtDate, fmtMoney } from '../../../lib/format';
import { readQuantity } from '../../../lib/numberInput';
import {
  changeLabel,
  changePct,
  computeInvoice,
  type InvoiceDetail,
  type InvoiceKind,
  isMoneyKind,
  KIND_OPTIONS,
  LEDGER_INVALIDATE,
  type LedgerTag,
  type Party,
  PARTY_TYPE_LABEL,
  PARTY_TYPES_OF,
  type PartyType,
  parseQty,
  qtyInput,
  useLedgerMeta,
  useLedgerScope,
  useOpenInvoices,
  usePriceHints,
  useVatGroups,
} from '../../../lib/ledger';
import { can, canAny } from '../../../lib/permissions';
import { useSaveWithDocument } from '../SaveWithDocument';
import { useAccess, useSession } from '../../../lib/session';
import { useProductLookup, useWarehouses } from '../../../lib/stock';
import { ProductPicker, unitsOfFamily } from '../stock/common';
import { DayField, Documents, FinanceBranchSelect, MoneyField, todayKey } from './common';
import { type LedgerBranch, NUM, PartySelect, TagPicker } from './ledgerCommon';
import { type Cari2Fields, discountOf, rateFromDiscount, splitError, updateSplit } from './settlementDiscount';
import { t as translate } from '../../../i18n';
import { paymentChoice } from './paymentChoice';

const PartyDialog = lazy(() => import('./PartiesPage').then((m) => ({ default: m.PartyDialog })));
const ProductDialog = lazy(() => import('../stock/ProductsPage').then((m) => ({ default: m.ProductDialog })));

const supplierNote = (s: { name: string; taxId: string }) => translate('{ad} için tedarikçi kartı bulunamadı; tedarikçiyi seçin.', { ad: s.taxId ? `${s.name} (VKN ${s.taxId})` : s.name });

interface LineDraft {
  key: number;
  productName: string;
  quantity: string;
  unit: string;
  /** Birim fiyat, TL (dört ondalık haneye kadar). */
  unitPrice: string;
  /** "g:<kdv grubu>" ya da "r:<oran>". */
  vat: string;
  vatIncluded: boolean;
  discount: string;
  otv: string;
  tags: LedgerTag[];
  open: boolean;
  /** Stok kartı (50. aşama); boşsa kalem stoğa işlenmez. */
  stockProductId: string;
  stockUnitId: string;
  stockLinkCleared?: boolean;
  /** Tevkifat kodu, KDV'nin onda kaçının alıcıda kaldığı ve %0 kalemde istisna kodu; eski taslakta yok. */
  withholdingCode?: string;
  withholdingRate?: string;
  exemptionCode?: string;
}

interface Draft {
  kind: InvoiceKind;
  isReturn: boolean;
  branchId: string;
  partyType: PartyType;
  partyId: string | null;
  partyName: string | null;
  counterBranchId: string;
  documentNo: string;
  documentDate: string;
  dueDate: string;
  description: string;
  paymentMethod: PaymentMethodKey;
  amount: string;
  expenseCategoryId: string;
  discount: string;
  shipping: string;
  shippingVatRate: string;
  rounding: string;
  tags: LedgerTag[];
  lines: LineDraft[];
  /** Onaylanınca stok girişinin yazılacağı depo (50. aşama). */
  stockWarehouseId: string;
  /** Eşleme: fatura kimliği → TL metni. */
  allocations: Record<string, string>;
  /** cari2: ödeme / tahsilatta iskonto (TL metni) ve oranı (%). */
  settlementOn?: boolean;
  settlementDiscount?: string;
  settlementRate?: string;
}

/** "33,3333" TL → 3333.33 kuruş (kuruşun yüzde birine kadar). */
export function unitPriceOf(text: string): number | null {
  const tl = readQuantity(text);
  return tl === null ? null : Math.round(tl * 10_000) / 100;
}

/** Kuruş (ondalıklı) → TL giriş metni: 3333.33 → "33,3333", 5000 → "50". */
export function unitPriceInput(kurus: number): string {
  const tl = (Math.round(kurus * 100) / 10_000).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  return tl.replace('.', ',');
}

/** Tam sayfa formda yazılan yeni belge tarayıcıda saklanır; sayfa kapanırsa geri yüklenebilir. */
const draftKey = (accountId: string | null, kind: string) => `ik.invoiceDraft.${accountId ?? '-'}.${kind}`;
function readStoredDraft(key: string): { d: Draft; incomingId: string | null; readItemId?: string | null; savedAt: string; requestId?: string; raw: string } | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const v = JSON.parse(raw) as { d?: Draft; incomingId?: string | null; readItemId?: string | null; savedAt?: string; requestId?: unknown };
    return v?.d && Array.isArray(v.d.lines) ? { raw, d: v.d, incomingId: v.incomingId ?? null, readItemId: v.readItemId ?? null, savedAt: v.savedAt ?? '', requestId: typeof v.requestId === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v.requestId) ? v.requestId : undefined } : null;
  } catch {
    return null;
  }
}
function clearStoredDraft(key: string, expected: string | null) {
  try {
    // Kayıt beklenirken başka pencerede yazılan taslağı silme.
    if (!expected || localStorage.getItem(key) !== expected) return;
    localStorage.removeItem(key);
  } catch {
    // Tarayıcı depolaması kapalıysa saklanmış taslak da yoktur.
  }
}

let lineKey = 0;
const emptyLine = (vat: string): LineDraft => ({ key: ++lineKey, productName: '', quantity: '1', unit: 'adet', unitPrice: '', vat, vatIncluded: false, discount: '', otv: '', tags: [], open: false, stockProductId: '', stockUnitId: '' });
const rateOf = (vat: string, groups: { id: string; rate: number }[]): number | null => {
  if (vat.startsWith('r:')) return Number(vat.slice(2));
  return groups.find((g) => g.id === vat.slice(2))?.rate ?? null;
};
/** Kalemin KDV oranında geçerli tevkifat ve istisna alanları; ötekiler gönderilmez. İrsaliyede ikisi de olmaz. */
const taxCodes = (l: LineDraft, rate: number | null, dispatch: boolean) => ({
  withholdingCode: (!dispatch && rate && l.withholdingCode?.trim()) || null,
  withholdingRate: (!dispatch && rate && Number(l.withholdingRate)) || null,
  exemptionCode: (!dispatch && rate === 0 && l.exemptionCode?.trim()) || null,
});
const signedKurus = (text: string): number | null => {
  const t = text.trim();
  if (!t) return 0;
  const neg = t.startsWith('-');
  const v = kurusOf(neg ? t.slice(1) : t);
  return v === null ? null : neg ? -v : v;
};

export function InvoiceFormDialog(props: {
  invoice: InvoiceDetail | null;
  branches: LedgerBranch[];
  initial?: { kind?: InvoiceKind; partyId?: string | null; partyName?: string | null; partyType?: PartyType; branchId?: string; /** Arka planda okunmuş belge: form onunla açılır. */ read?: FormRead };
  onClose(): void;
  onSaved?(saved: InvoiceDetail): void;
  /** "page": tam sayfa form (55. aşama). Varsayılan pencere. */
  mode?: 'dialog' | 'page';
}) {
  const { invoice } = props;
  const page = props.mode === 'page';
  const { accountId } = useSession();
  const writable = props.branches.filter((b) => b.canCreate);
  const meta = useLedgerMeta();
  const [d, setD] = useState<Draft>(() => {
    if (invoice) {
      return {
        kind: invoice.kind,
        isReturn: invoice.isReturn,
        branchId: invoice.branchId,
        partyType: invoice.partyType,
        partyId: invoice.partyId,
        partyName: invoice.partyName,
        counterBranchId: invoice.counterBranchId ?? '',
        documentNo: invoice.documentNo,
        documentDate: invoice.documentDate,
        dueDate: invoice.dueDate ?? '',
        description: invoice.description ?? '',
        paymentMethod: invoice.paymentMethod ?? 'BANK_TRANSFER',
        amount: isMoneyKind(invoice.kind) ? tlInput(invoice.grandTotal) : '',
        expenseCategoryId: invoice.expenseCategoryId ?? '',
        discount: invoice.discount ? tlInput(invoice.discount) : '',
        shipping: invoice.shipping ? tlInput(invoice.shipping) : '',
        shippingVatRate: String(invoice.shippingVatRate ?? 20),
        rounding: invoice.rounding ? tlInput(invoice.rounding) : '',
        tags: invoice.tags,
        lines: invoice.lines.map((l) => ({
          key: ++lineKey,
          productName: l.productName,
          quantity: qtyInput(l.quantity),
          unit: l.unit,
          unitPrice: unitPriceInput(l.unitPrice),
          vat: l.vatGroupId ? `g:${l.vatGroupId}` : `r:${l.vatRate}`,
          vatIncluded: l.vatIncluded,
          discount: l.discount ? tlInput(l.discount) : '',
          otv: l.otv ? tlInput(l.otv) : '',
          tags: l.tags,
          open: !!(l.discount || l.otv || l.vatIncluded || l.tags.length || l.withholdingCode || l.exemptionCode),
          withholdingCode: l.withholdingCode ?? '',
          withholdingRate: l.withholdingRate ? String(l.withholdingRate) : '',
          exemptionCode: l.exemptionCode ?? '',
          stockProductId: l.stockProductId ?? '',
          stockUnitId: l.stockUnitId ?? '',
        })),
        stockWarehouseId: invoice.stockWarehouseId ?? '',
        allocations: Object.fromEntries(invoice.allocations.map((a) => [a.invoiceId, tlInput(a.amount)])),
        settlementOn: discountOf(invoice as InvoiceDetail & Cari2Fields) > 0,
        settlementDiscount: discountOf(invoice as InvoiceDetail & Cari2Fields) ? tlInput(discountOf(invoice as InvoiceDetail & Cari2Fields)) : '',
        settlementRate: '',
      };
    }
    const kind = props.initial?.kind ?? 'PURCHASE';
    return {
      kind,
      isReturn: false,
      branchId: writable.some((b) => b.id === props.initial?.branchId) ? (props.initial?.branchId as string) : (writable[0]?.id ?? ''),
      partyType: props.initial?.partyType ?? PARTY_TYPES_OF[kind][0],
      partyId: props.initial?.partyId ?? null,
      partyName: props.initial?.partyName ?? null,
      counterBranchId: '',
      documentNo: '',
      documentDate: todayKey(),
      dueDate: '',
      description: '',
      paymentMethod: 'BANK_TRANSFER',
      amount: '',
      expenseCategoryId: '',
      discount: '',
      shipping: '',
      shippingVatRate: '20',
      rounding: '',
      tags: [],
      lines: isMoneyKind(kind) ? [] : [emptyLine('r:20')],
      stockWarehouseId: '',
      allocations: {},
    };
  });
  const recorded = useRef(false);
  const lastDraft = useRef<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  /** XML'den doldurulduysa kayıttan sonra bağlanacak gelen e-Fatura. */
  const [incomingId, setIncomingId] = useState<string | null>(null);
  /** Kalemlerin geldiği arka plan okuması; kaydedince faturaya bağlanır. */
  const [readItemId, setReadItemId] = useState<string | null>(null);
  const [importInfo, setImportInfo] = useState<{ severity: 'success' | 'warning' | 'info'; text: string; warnings: string[]; uncertainFields?: string[] } | null>(null);
  /** Belgedeki tedarikçinin kartı yoksa okunan ad ve vergi numarası; kart buradan açılır. */
  const [readSupplier, setReadSupplier] = useState<{ name: string; taxId: string } | null>(null);
  const [addingParty, setAddingParty] = useState(false);
  /** Stok kartı açılacak kalemin anahtarı. */
  const [addingCard, setAddingCard] = useState<number | null>(null);
  const [importError, setImportError] = useState<unknown>(null);
  const [importing, setImporting] = useState(false);
  const [matching, setMatching] = useState(false);
  const latestDraft = useRef(d);
  useLayoutEffect(() => { latestDraft.current = d; }, [d]);
  const originalLines = useRef(d.lines);
  const storeKey = draftKey(accountId, props.initial?.kind ?? 'PURCHASE');
  const safe = useSafePost({
    keepAfterSuccess: true,
    onHold: id => {
      if (!page || invoice || !lastDraft.current || recorded.current) return;
      try {
        if (localStorage.getItem(storeKey) !== lastDraft.current) return;
        const snapshot = JSON.stringify({ ...JSON.parse(lastDraft.current), requestId: id });
        localStorage.setItem(storeKey, snapshot);
        lastDraft.current = snapshot;
      } catch { /* Depolama kapalıysa kimlik yalnız açık formda kalır. */ }
    },
  });
  const [stored, setStored] = useState(() => (page && !invoice ? readStoredDraft(storeKey) : null));
  const set = (patch: Partial<Draft>) => {
    if (recorded.current) return;
    setDirty(true);
    setD((x) => ({ ...x, ...patch }));
  };
  const setLine = (key: number, patch: Partial<LineDraft>) => set({ lines: d.lines.map(l => {
    if (l.key !== key) return l;
    if (l.stockProductId && patch.productName !== undefined && patch.productName.trim() !== l.productName.trim()) {
      return { ...l, ...patch, stockProductId: '', stockUnitId: '', stockLinkCleared: true };
    }
    return { ...l, ...patch };
  }) });

  const branch = props.branches.find((b) => b.id === d.branchId);
  const businessId = invoice?.businessId ?? branch?.businessId;
  const branchOptions = !invoice ? writable : branch ? props.branches : [{
    id: invoice.branchId, name: invoice.branchName, businessId: invoice.businessId, businessName: '', canManage: false,
  }];
  const counters = props.branches.filter(b => b.id !== d.branchId && b.businessId === businessId);
  const keptCounter = invoice?.partyType === 'BRANCH' && !!invoice.counterBranchId &&
    d.counterBranchId === invoice.counterBranchId && d.counterBranchId !== d.branchId;
  const money = isMoneyKind(d.kind);
  const hasParty = d.partyType !== 'BRANCH';
  const groups = useVatGroups(businessId);
  const groupItems = groups.data?.items ?? [];
  const hints = usePriceHints(hasParty ? d.partyId : null, !money);
  const hintOf = (name: string) => hints.data?.items.find((h) => h.productName.toLocaleLowerCase('tr-TR') === name.trim().toLocaleLowerCase('tr-TR'));
  const expenseOk = d.kind === 'PURCHASE' && d.partyType === 'SUPPLIER' && !d.isReturn;
  // cari2: tahsilatta verilen iskonto da bir gider kategorisine yazılır.
  const { data: access } = useAccess();
  const categoryVisible = expenseOk || (d.kind === 'COLLECTION' && !!d.settlementOn);
  const readCategories = canAny(access, FINANCE_READERS);
  const categories = useFinanceCategories(businessId, false, categoryVisible && readCategories);
  // Stok bağlantısı (50. aşama): tedarikçiden alış faturası, stok modülü açık ve stok yetkisi varsa.
  const readStock = expenseOk && canAny(access, ['STOCK_VIEW', 'STOCK_ENTRY']) && !invoice?.stockTransferId;
  const stockWarehouses = useWarehouses({}, readStock);
  const outsideScope = stockWarehouses.isSuccess && Array.isArray(stockWarehouses.data.branches) &&
    !stockWarehouses.data.branches.some(b => b.id === d.branchId);
  const stockOk = readStock && !(invoice && outsideScope);
  const preserveStock = !!invoice && !stockOk && (!!invoice.stockWarehouseId || invoice.lines.some(l => l.stockProductId));
  const branchWarehouses = (stockWarehouses.data?.items ?? []).filter((w) => !w.archived && w.branchId === d.branchId && w.businessId === businessId);
  const activeCategories = readCategories ? (categories.data?.items ?? []).filter(c => !c.archivedAt && c.businessId === businessId) : [];
  // Kayıtlı ve değişmeyen kategori korunur. Yerel taslak yeni seçim sayılır.
  const warehouseMissing = stockOk && !!d.stockWarehouseId && !branchWarehouses.some(w => w.id === d.stockWarehouseId);
  const keptCategory = !!invoice?.expenseCategoryId && invoice.expenseCategoryId === d.expenseCategoryId;
  const categoryMissing = categoryVisible && !!d.expenseCategoryId && !activeCategories.some(c => c.id === d.expenseCategoryId);
  const warehouseBlocked = stockOk && !!d.stockWarehouseId && (warehouseMissing || stockWarehouses.isError);
  const categoryBlocked = categoryVisible && !keptCategory && !!d.expenseCategoryId && (categoryMissing || categories.isError);
  const stockLookup = useProductLookup(businessId, stockOk && !!d.stockWarehouseId && !warehouseBlocked);
  const stockProducts = stockLookup.data?.items ?? [];
  const stockUnits = stockLookup.data?.units ?? [];
  const { api } = useSession();
  // Belgeden okuma ve XML'den aktarma (55. aşama): yalnızca yeni alış faturasında.
  const importOk = !invoice && d.kind === 'PURCHASE' && d.partyType === 'SUPPLIER' && can(access, 'INVOICE_CREATE');
  const reader = useInvoiceReader(importOk);
  const matchOk = stockOk && can(access, 'INVOICE_CREATE');

  /** Eşleşmeleri stok kartı seçilmemiş kalemlere uygular; dönen satırlar yeni taslağa yazılır. */
  const resolveMatches = async (lines: LineDraft[], extra: { supplierTaxId?: string | null; partyId?: string | null }, meta?: { barcode?: string | null; code?: string | null }[]): Promise<{ lines: LineDraft[]; applied: number }> => {
    if (!matchOk || !businessId) return { lines, applied: 0 };
    const todo = lines.map((l, i) => ({ l, i })).filter(({ l }) => !l.stockProductId && l.productName.trim());
    if (!todo.length) return { lines, applied: 0 };
    const res = await api.post<{ lines: { match: ResolvedMatch | null }[] }>('/finance/line-matches/resolve', {
      businessId,
      supplierTaxId: extra.supplierTaxId ?? null,
      partyId: extra.partyId ?? null,
      lines: todo.map(({ l, i }) => ({ name: l.productName.trim().slice(0, 160), barcode: meta?.[i]?.barcode ?? null, code: meta?.[i]?.code ?? null })),
    });
    let applied = 0;
    const next = [...lines];
    todo.forEach(({ l, i }, k) => {
      const m = res.lines[k]?.match;
      if (!m) return;
      applied += 1;
      const qty = parseQty(l.quantity);
      const price = unitPriceOf(l.unitPrice);
      const scaled = qty !== null && price !== null ? applyMultiplier(qty, price, m.multiplier) : null;
      next[i] = {
        ...l,
        stockProductId: m.productId,
        stockUnitId: m.unitId,
        ...(scaled && m.multiplier !== 1 ? { quantity: qtyInput(scaled.quantity), unitPrice: unitPriceInput(scaled.unitPrice) } : {}),
      };
    });
    return { lines: next, applied };
  };

  /** Okunan taslağı forma doldurur; hiçbir şey kaydedilmez. */
  const fillFrom = async (draft: ReadDraft, party: { id: string; name: string } | null, source: string) => {
    const lines: LineDraft[] = draft.lines.slice(0, 200).map((l) => ({
      key: ++lineKey,
      productName: l.productName.slice(0, 160),
      quantity: qtyInput(l.quantity),
      unit: (l.unit || 'adet').slice(0, 20),
      unitPrice: unitPriceInput(l.unitPrice),
      vat: groupItems.find((g) => g.rate === l.vatRate) ? `g:${groupItems.find((g) => g.rate === l.vatRate)!.id}` : `r:${l.vatRate}`,
      vatIncluded: l.vatIncluded,
      discount: l.discount ? tlInput(l.discount) : '',
      otv: '',
      tags: [],
      open: !!(l.discount || l.vatIncluded || l.withholdingCode || l.exemptionCode),
      withholdingCode: l.withholdingCode ?? '',
      withholdingRate: l.withholdingRate ? String(l.withholdingRate) : '',
      exemptionCode: l.exemptionCode ?? '',
      stockProductId: '',
      stockUnitId: '',
    }));
    let applied = 0;
    let resolved = lines;
    try {
      const r = await resolveMatches(lines, { supplierTaxId: draft.supplierTaxId, partyId: party?.id ?? null }, draft.lines.map((l) => ({ barcode: l.barcode ?? null, code: l.sellerCode ?? null })));
      resolved = r.lines;
      applied = r.applied;
    } catch {
      // Eşleşme bulunamazsa kalemler stok kartı olmadan kalır; kullanıcı elle seçer.
    }
    const warehouse = applied && !d.stockWarehouseId ? (branchWarehouses[0]?.id ?? '') : d.stockWarehouseId;
    set({
      ...(draft.documentNo ? { documentNo: draft.documentNo.slice(0, 60) } : {}),
      ...(draft.documentDate ? { documentDate: draft.documentDate } : {}),
      ...(draft.dueDate ? { dueDate: draft.dueDate } : {}),
      isReturn: draft.isReturn,
      discount: draft.discount ? tlInput(draft.discount) : '',
      rounding: draft.rounding ? `${draft.rounding < 0 ? '-' : ''}${tlInput(Math.abs(draft.rounding))}` : '',
      ...(party ? { partyId: party.id, partyName: party.name } : {}),
      lines: resolved.length ? resolved : d.lines,
      stockWarehouseId: warehouse,
    });
    const notes = [...draft.warnings];
    setReadSupplier(!party && draft.supplierName ? { name: draft.supplierName, taxId: draft.supplierTaxId ?? '' } : null);
    if (!party && draft.supplierName) notes.push(supplierNote({ name: draft.supplierName, taxId: draft.supplierTaxId ?? '' }));
    setImportInfo({
      uncertainFields: draft.uncertainFields,
      severity: notes.length ? 'warning' : 'success',
      text: applied ? translate('{kaynak}: {n} kalem dolduruldu, {eslenen} kalem stok kartına eşlendi. Kontrol edip kaydedin; kaydedene kadar hiçbir şey yazılmaz.', { kaynak: source, n: resolved.length, eslenen: applied }) : translate('{kaynak}: {n} kalem dolduruldu. Kontrol edip kaydedin; kaydedene kadar hiçbir şey yazılmaz.', { kaynak: source, n: resolved.length }),
      warnings: notes,
    });
  };

  type Import = { draft: ReadDraft; party: ReadResult['party']; source: string; incomingId?: string | null; readItemId?: string | null; file?: File };
  const scope = useLedgerScope(importOk);
  const ledgerCurrency = recordedCurrency(scope.data?.businesses.find(b => b.id === businessId)?.currency);
  const [pending, setPending] = useState<(Import & { id: number; businessId: string; currency: string; target: string; rate?: number | null }) | null>(null);
  const sequence = useRef(0);
  const converting = useRef(false);
  const decision = useDocumentCurrency(String(pending?.id), pending ? {
    currencyMismatch: true, currency: pending.currency, businessCurrency: pending.target, suggestedRate: pending.rate,
  } : undefined, importError, importing);
  const finishImport = async (item: Import) => {
    await fillFrom(item.draft, item.party, item.source);
    if (recorded.current) return;
    setIncomingId(item.incomingId ?? null);
    setReadItemId(item.readItemId ?? null);
    const attachment = item.file;
    if (attachment) setFile(previous => previous ?? attachment);
  };
  const prepareImport = async (item: Import, info?: ReadResult) => {
    if (!businessId || recorded.current) return;
    const currency = recordedCurrency(item.draft.currency);
    const target = recordedCurrency(info?.businessCurrency) ?? ledgerCurrency;
    if (currency && !target) throw new UserError(translate('İşletmenin para birimi doğrulanamadı. Belge forma aktarılmadı.'));
    if ((info?.businessCurrency && !recordedCurrency(info.businessCurrency)) || (item.draft.currency && !currency) ||
        (info?.currencyMismatch && (!currency || currency === target)) ||
        (ledgerCurrency && target !== ledgerCurrency)) throw new UserError(translate('Beklenmeyen yanıt'));
    if (currency && target && currency !== target) {
      const rate = info?.suggestedRate ?? (target === 'TRY' ? item.draft.exchangeRate : null);
      setPending({ ...item, id: ++sequence.current, businessId, currency, target, rate });
      return;
    }
    if (currency && currency === target) {
      const warnings = item.draft.warnings.filter(w => w !== `Belge ${currency} cinsinden; tutarlar TL olarak aktarıldı, kontrol edin.`);
      await finishImport({ ...item, draft: { ...item.draft, warnings } });
    } else await finishImport(item);
  };
  const applyCurrency = async () => {
    if (!pending || !decision.ready || converting.current || importing || pending.businessId !== businessId || recorded.current) return;
    converting.current = true;
    setImporting(true);
    setImportError(null);
    try {
      const { draft, currency, target } = pending;
      const amounts = await api.post<{
        businessCurrency: string; exchangeRate: number; lines: {unitPrice: number; discount: number}[];
        discount: number; expectedTotal: number | null;
      }>('/finance/invoice-reader/convert', {
        businessId, currency, ...decision.body,
        lines: draft.lines.map(({unitPrice,discount}) => ({unitPrice,discount})),
        discount: draft.discount, expectedTotal: draft.expectedTotal,
      });
      if (amounts.businessCurrency !== target || (ledgerCurrency && ledgerCurrency !== target) ||
          amounts.exchangeRate !== (decision.body.exchangeRate ?? 1) ||
          !Array.isArray(amounts.lines) || amounts.lines.length !== draft.lines.length ||
          amounts.lines.some(l => !Number.isFinite(l?.unitPrice) || !Number.isSafeInteger(l?.discount)) ||
          !Number.isSafeInteger(amounts.discount) || (amounts.expectedTotal !== null && !Number.isSafeInteger(amounts.expectedTotal))) {
        throw new UserError(translate('Beklenmeyen yanıt'));
      }
      const raw = decision.body.acknowledgeCurrency;
      const warnings = draft.warnings.filter(w => w !== `Belge ${currency} cinsinden; tutarlar TL olarak aktarıldı, kontrol edin.`);
      if (raw) warnings.push(translate('Tutarlar aynı kalır. Onaylamadan önce taslaktaki fiyatları düzeltin.'));
      await finishImport({ ...pending, draft: {
        ...draft, currency: target, warnings, rounding: raw ? draft.rounding : 0,
        discount: amounts.discount, expectedTotal: amounts.expectedTotal,
        lines: draft.lines.map((line, i) => ({ ...line, unitPrice: amounts.lines[i]!.unitPrice, discount: amounts.lines[i]!.discount })),
      } });
      setPending(null);
    } catch (err) {
      setImportError(err);
    } finally {
      converting.current = false;
      setImporting(false);
    }
  };

  const importXml = async (f: File) => {
    if (!businessId) return;
    setImportError(null);
    setImporting(true);
    try {
      const form = new FormData();
      form.append('file', f);
      const r = await api.upload<UploadResult>(`/finance/e-belge/upload?businessId=${businessId}`, form);
      if (r.incoming.status === 'CONVERTED') {
        setImportInfo({ severity: 'warning', text: translate('{documentNo} numaralı e-Fatura zaten bir faturaya aktarılmış. Aynı faturayı ikinci kez girmeyin.', { documentNo: r.incoming.documentNo }), warnings: [] });
        return;
      }
      if (recorded.current) return;
      if (r.incoming.businessId !== businessId || (r.draft.currency && r.incoming.currency !== r.draft.currency)) {
        throw new UserError(translate('Beklenmeyen yanıt'));
      }
      await prepareImport({ draft: { ...r.draft, currency: r.draft.currency ?? r.incoming.currency }, party: r.party, incomingId: r.incoming.status === 'NEW' ? r.incoming.id : null, source: translate("e-Fatura XML'i") });
    } catch (e) {
      setImportError(e);
    } finally {
      setImporting(false);
    }
  };
  /** Okunmayı bekleyen ya da okunmuş belge: model seçilir, istenirse yeniden okunur. */
  const [readFile, setReadFile] = useState<{ file: File; done: boolean; itemId?: string } | null>(null);
  const opened = useRef(true);
  useEffect(() => {
    opened.current = true;
    return () => { opened.current = false; };
  }, []);
  /** Okuma sunucuda sürer (yeni sunucu); yoksa eski yol: yanıt gelene kadar beklenir. */
  const background = !!reader.data?.background;
  const pendingReads = usePendingReads(businessId, importOk && background);
  const takeRead = async (item: FormRead, file: File | null) => {
    if (!item.result || recorded.current) return;
    const { result } = item;
    await prepareImport({
      draft: item.duplicate ? { ...result.draft, warnings: [...result.draft.warnings, item.duplicate] } : result.draft,
      party: result.party, source: translate('Belge okuyucu'), readItemId: item.id,
      file: file && !/\.gif$/i.test(item.fileName) ? file : undefined,
    }, result);
  };
  /** Daha önce okunmuş belgeyi (bildirimden ya da listeden) forma alır. */
  const openRead = async (id: string, known?: FormRead) => {
    setImportError(null);
    setImporting(true);
    try {
      const item = known ?? await api.get<FormRead>(formReadPath(id));
      const file = await readFileOf(api, item).catch(() => null);
      if (!opened.current) return;
      if (file) setReadFile({ file, done: true, itemId: id });
      const done = await waitRead(api, id, () => opened.current);
      if (done) await takeRead(done, file);
    } catch (e) {
      setImportError(e);
      if (e instanceof ReadDetached) setReadFile(null);
    } finally {
      setImporting(false);
      void pendingReads.refetch();
    }
  };
  /** Dolu formun üstüne alınmak istenen okuma; önce sorulur. */
  const [replacing, setReplacing] = useState<string | null>(null);
  const readDocument = async (f: File, model: string | null = null) => {
    if (!businessId) return;
    setImportError(null);
    setImporting(true);
    try {
      if (background && isReaderFile(f)) {
        const id = await startRead(api, businessId, f, model, (readFile?.file === f && readFile.itemId) || null);
        setReadFile({ file: f, done: false, itemId: id });
        const before = JSON.stringify(latestDraft.current);
        const done = await waitRead(api, id, () => opened.current);
        if (!done) return;
        // Okuma sürerken forma yazıldıysa sonuç sormadan üstüne gelmez; vazgeçilirse belge listede kalır.
        if (JSON.stringify(latestDraft.current) !== before) {
          setReadFile(null);
          setReplacing(id);
          return;
        }
        await takeRead(done, f);
        return;
      }
      const form = new FormData();
      form.append('file', f);
      const r = await api.upload<ReadResult>(`/finance/invoice-reader/read?businessId=${businessId}${model ? `&model=${encodeURIComponent(model)}` : ''}`, form);
      if (recorded.current) return;
      await prepareImport({ draft: r.draft, party: r.party, source: r.via === 'XML' ? translate("e-Fatura XML'i") : translate('Belge okuyucu'),
        file: r.via === 'READER' && !/\.gif$/i.test(f.name) ? f : undefined }, r);
    } catch (e) {
      setImportError(e);
      if (e instanceof ReadDetached) setReadFile(null);
    } finally {
      setImporting(false);
      setReadFile((x) => x && { ...x, done: true });
      // Kalan kredi değişti.
      if (asksBeforeRead(reader.data)) void reader.refetch();
      if (background) void pendingReads.refetch();
    }
  };
  // Bildirimden gelindi: gereken bilgiler yüklenince belge bir kez forma alınır.
  const initialRead = useRef(props.initial?.read);
  const readReady = importOk && background && !groups.isPending && !scope.isPending && !(readStock && stockWarehouses.isPending) && !stored;
  useEffect(() => {
    const item = initialRead.current;
    if (!item || !readReady || businessId !== item.businessId) return;
    initialRead.current = undefined;
    // Kişi bu arada yazmaya başladıysa yazdıkları kalır; belge listeden alınır.
    if (dirty) return;
    void openRead(item.id, item);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readReady, businessId]);
  const applyMatchesNow = async () => {
    if (matching || importing) return;
    setMatching(true);
    setImportError(null);
    setImportInfo(null);
    try {
      const r = await resolveMatches(d.lines, { partyId: d.partyId });
      // Yavaş yanıt, kullanıcının değiştirdiği satırları geri almasın.
      const latest = latestDraft.current;
      if (latest.lines !== d.lines || latest.branchId !== d.branchId || latest.partyId !== d.partyId) return;
      setD(current => current.lines === d.lines && current.branchId === d.branchId && current.partyId === d.partyId
        ? { ...current, lines: r.lines } : current);
      setDirty(true);
      setImportInfo({ severity: r.applied ? 'success' : 'info', text: r.applied ? translate('{applied} kalem stok kartına eşlendi.', { applied: r.applied }) : translate('Eşleşen kalem bulunamadı. Stok kartlarını elle seçebilir, eşleşmeyi fatura satırı eşleşmelerine ekleyebilirsiniz.'), warnings: [] });
    } catch (e) {
      setImportError(e);
    } finally {
      setMatching(false);
    }
  };

  // Tam sayfa yeni belge: yazılanlar tarayıcıda saklanır, sayfadan çıkarken uyarılır.
  useEffect(() => {
    if (!page || invoice || !dirty || recorded.current) return;
    try {
      const requestId = safe.reserve('/finance/invoices');
      const snapshot = JSON.stringify({ d, incomingId, readItemId, requestId, savedAt: new Date().toISOString() });
      localStorage.setItem(storeKey, snapshot);
      lastDraft.current = snapshot;
    } catch {
      // Depolama doluysa ya da kapalıysa saklanmaz; form yine çalışır.
    }
  }, [page, invoice, dirty, d, incomingId, readItemId, storeKey, safe]);
  useLayoutEffect(() => {
    if (!page || !dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [page, dirty]);

  const open = useOpenInvoices(money ? d.partyId : null, d.kind === 'COLLECTION' ? 'COLLECTION' : 'PAYMENT', invoice?.id, money);

  const parsed = d.lines.map((l) => ({
    quantity: parseQty(l.quantity),
    unitPrice: unitPriceOf(l.unitPrice),
    vatRate: rateOf(l.vat, groupItems),
    discount: l.discount.trim() ? kurusOf(l.discount) : 0,
    otv: l.otv.trim() ? kurusOf(l.otv) : 0,
  }));
  const calc = useMemo(
    () =>
      computeInvoice(
        d.lines.map((l, i) => ({
          quantity: parsed[i].quantity ?? 0,
          unitPrice: parsed[i].unitPrice ?? 0,
          vatRate: parsed[i].vatRate ?? 0,
          vatIncluded: l.vatIncluded,
          discount: parsed[i].discount ?? 0,
          otv: parsed[i].otv ?? 0,
          withholdingRate: taxCodes(l, parsed[i].vatRate, d.kind === 'DISPATCH').withholdingRate,
        })),
        { discount: kurusOf(d.discount) ?? 0, shipping: kurusOf(d.shipping) ?? 0, shippingVatRate: Number(d.shippingVatRate) || 0, rounding: signedKurus(d.rounding) ?? 0 },
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [d.kind, d.lines, d.discount, d.shipping, d.shippingVatRate, d.rounding, groups.data],
  );
  const amount = kurusOf(d.amount) ?? 0;
  const allocated = Object.values(d.allocations).reduce((a, t) => a + (kurusOf(t) ?? 0), 0);
  // cari2: iskonto. Borcu kapatan = tutar + iskonto; oran, eşleme için seçilen açık faturaların toplamına göre.
  const settlementOn = money && !!d.settlementOn;
  const settlementDiscount = settlementOn ? (kurusOf(d.settlementDiscount ?? '') ?? 0) : 0;
  const closing = amount + settlementDiscount;
  const selectedOpen = (() => {
    const picked = (open.data?.items ?? []).filter((o) => (kurusOf(d.allocations[o.id] ?? '') ?? 0) > 0);
    return picked.length ? picked.reduce((a, o) => a + o.open, 0) : null;
  })();
  const shownRate = d.settlementRate ?? '';
  const rateHint = selectedOpen !== null && settlementDiscount > 0 && !shownRate ? rateFromDiscount(selectedOpen, settlementDiscount) : null;
  /** Oran ↔ iskonto ↔ tahsil edilen: biri değişince diğerleri seçilen açık tutara göre güncellenir. */
  const changeSplit = (field: 'rate' | 'discount' | 'amount', text: string) => {
    const value = field === 'rate' ? (text.trim() ? Number(text.replace(',', '.')) : null) : text.trim() ? kurusOf(text) : null;
    if (field === 'rate' && value !== null && !Number.isFinite(value)) return set({ settlementRate: text });
    const next = updateSplit(field, value, selectedOpen, { amount: kurusOf(d.amount), discount: settlementDiscount, rate: null });
    set({
      settlementRate: field === 'rate' ? text : next.rate !== null ? String(next.rate).replace('.', ',') : '',
      settlementDiscount: field === 'discount' ? text : next.discount ? tlInput(next.discount) : '',
      amount: field === 'amount' ? text : next.amount !== null && next.amount !== undefined ? tlInput(next.amount) : d.amount,
    });
  };

  const save = useSaveWithDocument<InvoiceDetail>({
    waitFor: invoice ? 'ledger-invoice' : undefined,
    file,
    path: id => `/finance/documents/INVOICE/${id}`,
    documentLink: id => `/panel/finans/faturalar?belge=${encodeURIComponent(id)}`,
    invalidate: [...LEDGER_INVALIDATE, 'einvoice-incoming', 'einvoice-detail', 'invoice-form-reads'],
    onClose: props.onClose,
    onRecorded: () => {
      recorded.current = true;
      setDirty(false);
    },
    onDone: (saved) => {
      props.onSaved?.(saved);
      if (!page || !props.onSaved) props.onClose();
    },
    write: async (api, body) => {
      const writing = invoice ? api.patch<InvoiceDetail>(`/finance/invoices/${invoice.id}`, body) : safe.post<InvoiceDetail>(api, '/finance/invoices', body);
      const submitted = lastDraft.current;
      const saved = await writing;
      if (page && !invoice && saved?.id && submitted) clearStoredDraft(storeKey, submitted);
      return saved;
    },
    afterWrite: async (api, saved) => {
      if (incomingId && saved?.id && saved.kind === 'PURCHASE') {
        try {
          await api.post(`/finance/e-belge/incoming/${incomingId}/link`, { invoiceId: saved.id });
        } catch {
          // Fatura kaydedildi; bağlantı kurulamazsa gelen e-Fatura listede bekler, oradan yok sayılabilir.
        }
      }
      if (readItemId && saved?.id && saved.kind === 'PURCHASE') {
        // Bağlanamazsa belge "kaydedilmemiş okumalar" listesinde kalır, oradan kaldırılabilir.
        await linkRead(api, readItemId, saved.id).catch(() => undefined);
      }
    },
  });

  const pickKind = (kind: InvoiceKind) => {
    const types = PARTY_TYPES_OF[kind];
    const partyType = types.includes(d.partyType) ? d.partyType : types[0];
    set({
      kind,
      partyType,
      isReturn: kind === 'SALES' || kind === 'PURCHASE' ? d.isReturn : false,
      ...(partyType !== d.partyType ? { partyId: null, partyName: null } : {}),
      lines: isMoneyKind(kind) ? [] : d.lines.length ? d.lines : [emptyLine('r:20')],
      tags: [],
      allocations: {},
    });
  };
  const pickParty = (p: Party | null) => {
    const term = p?.paymentTermDays;
    set({
      partyId: p?.id ?? null,
      partyName: p?.name ?? null,
      allocations: {},
      ...(p && !d.dueDate && term !== null && term !== undefined && !money && d.kind !== 'DISPATCH' && d.documentDate ? { dueDate: shiftDay(d.documentDate, term) } : {}),
    });
  };
  /** Eski vadeden başlayarak açık faturalara dağıtır. */
  const autoAllocate = () => {
    let left = closing;
    const next: Record<string, string> = {};
    for (const o of open.data?.items ?? []) {
      if (left <= 0) break;
      const take = Math.min(left, o.open);
      next[o.id] = tlInput(take);
      left -= take;
    }
    set({ allocations: next });
  };

  const choice = paymentChoice(meta, d.paymentMethod, paymentMethod => set({ paymentMethod }), 'ledger');
  const saveBlocked = !!pending || save.isPending || importing || matching || warehouseBlocked || categoryBlocked || (money && !choice.valid);
  const submit = (send: boolean) => {
    if (saveBlocked) return;
    if (invoice ? invoice.branchId !== d.branchId : !writable.some(b => b.id === d.branchId)) return setError(translate('Şubeyi seçin.'));
    if (hasParty && !d.partyId) return setError(translate('{tur} seçin.', { tur: translate(PARTY_TYPE_LABEL[d.partyType]) }));
    if (!hasParty && !keptCounter && !counters.some(b => b.id === d.counterBranchId)) return setError(translate('Karşı şubeyi seçin.'));
    if (!d.documentDate) return setError(translate('Belge tarihini seçin.'));
    if (!money && !d.documentNo.trim()) return setError(translate('Belge numarasını yazın.'));
    if (d.dueDate && d.dueDate < d.documentDate) return setError(translate('Vade tarihi belge tarihinden önce olamaz.'));
    const body: Record<string, unknown> = {
      ...(invoice ? {} : { branchId: d.branchId, kind: d.kind }),
      partyType: d.partyType,
      partyId: hasParty ? d.partyId : null,
      counterBranchId: hasParty ? null : d.counterBranchId,
      documentDate: d.documentDate,
      dueDate: d.dueDate || null,
      description: d.description.trim() || null,
      tagIds: d.tags.map((t) => t.id),
      submit: send,
    };
    if (d.documentNo.trim()) body.documentNo = d.documentNo.trim();
    if (money) {
      if (!amount) return setError(translate('Tutarı girin.'));
      if (allocated > closing) return setError(settlementDiscount ? translate('Faturalara ayrılan tutar, tutar ile iskontonun toplamını aşamaz.') : translate('Faturalara ayrılan tutar belge tutarını aşamaz.'));
      if (settlementOn && kurusOf(d.settlementDiscount ?? '') === null && (d.settlementDiscount ?? '').trim()) return setError(translate('İskonto tutarı geçersiz.'));
      const splitProblem = splitError({ amount, discount: settlementDiscount, selectedOpen });
      if (splitProblem) return setError(splitProblem);
      const allocations = [];
      for (const [invoiceId, text] of Object.entries(d.allocations)) {
        if (!text.trim()) continue;
        const v = kurusOf(text);
        if (v === null) return setError(translate('Eşleme tutarlarından biri geçersiz.'));
        const target = open.data?.items.find((o) => o.id === invoiceId);
        if (target && v > target.open) return setError(translate('{documentNo} numaralı faturanın açık tutarı {tutar}; daha fazlası ayrılamaz.', { documentNo: target.documentNo, tutar: fmtMoney(target.open) }));
        if (v > 0) allocations.push({ invoiceId, amount: v });
      }
      body.amount = amount;
      body.paymentMethod = d.paymentMethod;
      body.allocations = allocations;
      body.settlementDiscount = settlementDiscount;
      if (d.kind === 'COLLECTION') body.expenseCategoryId = settlementDiscount && d.expenseCategoryId ? d.expenseCategoryId : null;
    } else {
      if (!d.lines.length) return setError(translate('En az bir kalem ekleyin.'));
      const lines = [];
      for (let i = 0; i < d.lines.length; i += 1) {
        const l = d.lines[i];
        const p = parsed[i];
        const linked = preserveStock && l.stockProductId ? originalLines.current.find(line => line.key === l.key) : undefined;
        const no = translate('{n}. kalem', { n: i + 1 });
        if (!l.productName.trim()) return setError(translate('{no}: ürün adını yazın.', { no }));
        if (p.quantity === null) return setError(translate('{no}: miktar geçersiz (en çok üç ondalık hane).', { no }));
        if (!l.unit.trim()) return setError(translate('{no}: birimi yazın.', { no }));
        if (p.unitPrice === null && d.kind !== 'DISPATCH') return setError(translate('{no}: birim fiyat geçersiz.', { no }));
        if (p.vatRate === null) return setError(translate('{no}: KDV oranını seçin.', { no }));
        if (p.discount === null || p.otv === null) return setError(translate('{no}: iskonto ya da ÖTV tutarı geçersiz.', { no }));
        const codes = taxCodes(l, p.vatRate, d.kind === 'DISPATCH');
        if (!codes.withholdingCode !== !codes.withholdingRate) return setError(translate('{no}: tevkifat kodunu ve oranını birlikte yazın.', { no }));
        if (codes.withholdingCode && !/^[68]\d{2}$/.test(codes.withholdingCode)) return setError(translate('{no}: tevkifat kodu 6 ya da 8 ile başlayan üç rakamdır.', { no }));
        if (codes.withholdingCode && codes.withholdingCode.startsWith('8') !== (codes.withholdingRate === 10)) return setError(translate('{no}: 8 ile başlayan kodun oranı 10/10, 6 ile başlayanın 1/10 ile 9/10 arasıdır.', { no }));
        if (codes.exemptionCode && !/^[23]\d{2}$/.test(codes.exemptionCode)) return setError(translate('{no}: istisna kodu 2 ya da 3 ile başlayan üç rakamdır.', { no }));
        lines.push({
          productName: l.productName.trim(),
          quantity: p.quantity,
          unit: l.unit.trim(),
          unitPrice: p.unitPrice ?? 0,
          vatRate: p.vatRate,
          vatGroupId: l.vat.startsWith('g:') ? l.vat.slice(2) : null,
          vatIncluded: l.vatIncluded,
          discount: p.discount,
          otv: p.otv,
          ...codes,
          tagIds: l.tags.map((t) => t.id),
          ...(stockOk ? { stockProductId: d.stockWarehouseId && l.stockProductId ? l.stockProductId : null, stockUnitId: d.stockWarehouseId && l.stockProductId && l.stockUnitId ? l.stockUnitId : null }
            : linked?.stockProductId ? { stockProductId: linked.stockProductId, stockUnitId: linked.stockUnitId || null } : {}),
        });
      }
      const rounding = signedKurus(d.rounding);
      if (rounding === null || Math.abs(rounding) > 100) return setError(translate('Yuvarlama farkı en çok 1,00 TL olabilir.'));
      if (d.kind !== 'DISPATCH' && calc.grandTotal <= 0) return setError(translate('Belge toplamı sıfır olamaz.'));
      // Sunucu satırları yeniden yazar. Başlık düzeltmesi görünmeyen stok bağını silmemeli.
      if (!preserveStock || d.lines !== originalLines.current) body.lines = lines;
      body.discount = kurusOf(d.discount) ?? 0;
      body.shipping = kurusOf(d.shipping) ?? 0;
      body.shippingVatRate = Number(d.shippingVatRate) || 0;
      body.rounding = rounding;
      if (d.kind === 'SALES' || d.kind === 'PURCHASE') body.isReturn = d.isReturn;
      body.expenseCategoryId = expenseOk && d.expenseCategoryId ? d.expenseCategoryId : null;
      if (stockOk) body.stockWarehouseId = d.stockWarehouseId || null;
    }
    setError(null);
    save.mutate(body);
  };

  const close = () => {
    if (!save.isPending) dirty ? setLeaving(true) : props.onClose();
  };
  const vatOptions = (l: LineDraft) => {
    const opts = groupItems.map((g) => ({ value: `g:${g.id}`, label: `${g.name} (%${g.rate})` }));
    if (!opts.some((o) => o.value === l.vat)) opts.push({ value: l.vat, label: l.vat.startsWith('r:') ? `%${l.vat.slice(2)}` : translate('Arşivli KDV grubu') });
    return opts;
  };
  const kindLabel = translate(KIND_OPTIONS.find((k) => k.key === d.kind)?.label ?? '');

  const leave = () => {
    if (page && !invoice) clearStoredDraft(storeKey, lastDraft.current);
    props.onClose();
  };
  const categoryWarning = categoryBlocked
    ? categories.isPending ? translate('Yükleniyor…') : translate('Bu kategori kullanılamıyor. Başka bir kategori seçin veya seçimi kaldırın.')
    : undefined;
  const categoryOption = categoryMissing && (
    <MenuItem disabled value={d.expenseCategoryId}>{keptCategory ? invoice?.expenseCategoryName : readCategories && categories.isPending ? translate('Yükleniyor…') : translate('Kategoriyi yeniden seçin')}</MenuItem>
  );
  const body = (
    <Stack spacing={2} sx={{ mt: 1 }}>
      {stored && !dirty && (
        <Alert
          severity="info"
          action={
            <Stack direction="row" spacing={1}>
              <Button
                color="inherit"
                size="small"
                onClick={() => {
                  // Diğer sekme taslağı kaydetmiş veya yerine yeni bir belge bırakmış olabilir.
                  const latest = readStoredDraft(storeKey);
                  if (latest?.raw !== stored.raw) {
                    setStored(latest);
                    return;
                  }
                  setD({ ...stored.d, lines: stored.d.lines.map((l) => ({ ...l, key: ++lineKey })) });
                  if (stored.requestId) {
                    safe.resume('/finance/invoices', stored.requestId);
                  }
                  setIncomingId(stored.incomingId);
                  setReadItemId(stored.readItemId ?? null);
                  // Taslak seçildi: bildirimdeki belge üstüne yazılmaz, listede bekler.
                  initialRead.current = undefined;
                  setDirty(true);
                  setStored(null);
                }}
              >
                {translate('Geri yükle')}
              </Button>
              <Button
                color="inherit"
                size="small"
                onClick={() => {
                  clearStoredDraft(storeKey, stored.raw);
                  setStored(null);
                }}
              >
                {translate('Sil')}
              </Button>
            </Stack>
          }
        >
          {translate('Kaydedilmemiş bir belge taslağınız var')}{stored.savedAt ? ` (${fmtDate(stored.savedAt.slice(0, 10))})` : ''}.
        </Alert>
      )}
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
        <TextField select size="small" label={translate('Belge türü')} value={d.kind} onChange={(e) => pickKind(e.target.value as InvoiceKind)} fullWidth disabled={!!invoice || !!pending || importing}>
          {KIND_OPTIONS.map((k) => (
            <MenuItem key={k.key} value={k.key}>
              {translate(k.label)}
            </MenuItem>
          ))}
        </TextField>
        <FinanceBranchSelect branches={branchOptions} value={d.branchId} onChange={(branchId) => {
          if (branchId === d.branchId) return;
          const changedBusiness = writable.find(b => b.id === branchId)?.businessId !== businessId;
          if (changedBusiness) {
            setIncomingId(null);
            setImportInfo(null);
          }
          set({
            branchId, stockWarehouseId: '', counterBranchId: '', allocations: {},
            ...(changedBusiness ? {
              partyId: null, partyName: null, expenseCategoryId: '', tags: [],
              lines: d.lines.map(line => {
                const rate = rateOf(line.vat, groupItems);
                return { ...line, tags: [], stockProductId: '', stockUnitId: '', vat: rate === null ? '' : `r:${rate}` };
              }),
            } : {}),
          });
        }} required fullWidth disabled={!!invoice || !!pending || importing || matching || save.isPending} />
        {PARTY_TYPES_OF[d.kind].length > 1 && (
          <TextField select size="small" label={translate('Karşı taraf')} disabled={!!pending || importing} value={d.partyType} onChange={(e) => set({ partyType: e.target.value as PartyType, partyId: null, partyName: null })} fullWidth>
            {PARTY_TYPES_OF[d.kind].map((t) => (
              <MenuItem key={t} value={t}>
                {translate(PARTY_TYPE_LABEL[t])}
              </MenuItem>
            ))}
          </TextField>
        )}
      </Stack>
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={2}>
        {hasParty ? (
          <PartySelect
            businessId={businessId}
            role={d.partyType === 'SUPPLIER' ? 'SUPPLIER' : 'CUSTOMER'}
            value={d.partyId}
            fallbackName={d.partyName}
            onChange={pickParty}
            label={translate(PARTY_TYPE_LABEL[d.partyType])}
            required
          />
        ) : (
          <TextField select size="small" label={translate('Karşı şube')} value={d.counterBranchId} onChange={(e) => set({ counterBranchId: e.target.value })} required fullWidth>
            {keptCounter && !counters.some(b => b.id === d.counterBranchId) && <MenuItem disabled value={d.counterBranchId}>{invoice.partyName}</MenuItem>}
            {counters
              .map((b) => (
                <MenuItem key={b.id} value={b.id}>
                  {b.name}
                </MenuItem>
              ))}
          </TextField>
        )}
        <TextField
          size="small"
          label={translate('Belge no')}
          value={d.documentNo}
          onChange={(e) => set({ documentNo: e.target.value })}
          required={!money}
          fullWidth
          helperText={money ? translate('Boş bırakılırsa numara kendiliğinden verilir.') : undefined}
          slotProps={{ htmlInput: { maxLength: 60 } }}
        />
        <DayField label={translate('Belge tarihi')} value={d.documentDate} onChange={(documentDate) => set({ documentDate })} max={todayKey()} required fullWidth />
        {!money && d.kind !== 'DISPATCH' && <DayField label={translate('Vade tarihi')} value={d.dueDate} onChange={(dueDate) => set({ dueDate })} min={d.documentDate} fullWidth />}
      </Stack>
      {(d.kind === 'SALES' || d.kind === 'PURCHASE') && (
        <FormControlLabel control={<Checkbox checked={d.isReturn} onChange={(e) => set({ isReturn: e.target.checked })} />} label={translate('İade faturası (bakiyeyi ters yönde etkiler)')} />
      )}
      {importOk && (
        <Box role="group" aria-label={translate('Belgeden doldur')}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1} alignItems={{ sm: 'center' }}>
            <Button component="label" size="small" variant="outlined" disabled={!!pending || matching || importing || save.isPending || !businessId}>
              {translate('XML\'den aktar')}
              <input
                type="file"
                hidden
                accept=".xml,application/xml,text/xml"
                aria-label={translate('e-Fatura XML dosyası')}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void importXml(f);
                }}
              />
            </Button>
            <Button component="label" size="small" variant="outlined" disabled={!!pending || matching || importing || save.isPending || !businessId}>
              {translate('Belgeden oku')}
              <input
                type="file"
                hidden
                accept={reader.data?.enabled === false ? INVOICE_LOCAL_ACCEPT : `${INVOICE_FILE_ACCEPT},${INVOICE_TEXT_ACCEPT}`}
                aria-label={translate('Okunacak fatura dosyası')}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (!f) return;
                  if (isReaderFile(f) && asksBeforeRead(reader.data)) {
                    setImportError(null);
                    setReadFile({ file: f, done: false });
                  } else {
                    setReadFile(null);
                    void readDocument(f);
                  }
                }}
              />
            </Button>
            <Typography variant="caption" color="text.secondary">
              {importing && !readFile
                ? translate('Okunuyor…')
                : reader.data?.enabled === false
                  ? `${reader.data.reason ?? translate('Belge okuyucu bağlı değil.')} ${translate('Fotoğraf ve PDF okunmaz; e-Fatura XML, CSV, JSON, HTML ve metin dosyaları yine okunur.')}`
                  : translate('Okunan kalemleri kontrol edin; kaydedene kadar hiçbir şey yazılmaz.')}
            </Typography>
          </Stack>
          {readFile && reader.data && (
            <InvoiceReadCard key={`${readFile.file.name}-${readFile.file.size}-${readFile.file.lastModified}`} file={readFile.file} status={reader.data} busy={importing} disabled={!!pending || matching || save.isPending || !businessId || !reader.data.enabled}
              done={readFile.done} replaces={d.lines.some((l) => l.productName.trim())} canLeave={background} onRead={(model) => void readDocument(readFile.file, model)} onClear={() => setReadFile(null)} />
          )}
          <PendingReads items={(pendingReads.data?.items ?? []).filter((i) => i.id !== readItemId && i.id !== readFile?.itemId)} disabled={!!pending || matching || importing || save.isPending}
            onTake={(i) => (i.status === 'READ' && (stored || dirty) ? setReplacing(i.id) : void openRead(i.id))}
            onDrop={(i) => void dropRead(api, i.id).catch(setImportError).finally(() => void pendingReads.refetch())} />
          <ReadCreditHelp status={reader.data} error={importError} access={access} />
          {pending && <Stack spacing={1} sx={{ mt: 1 }}>
            {decision.fields}
            <Stack direction="row" spacing={1}>
              <Button disabled={importing} onClick={() => { setPending(null); setImportError(null); }}>{translate('Vazgeç')}</Button>
              <Button variant="contained" disabled={importing || !decision.ready || pending.businessId !== businessId} onClick={() => void applyCurrency()}>{translate('Uygula')}</Button>
            </Stack>
          </Stack>}
          <UncertainFields fields={importInfo?.uncertainFields} />
          {importInfo && (
            <Alert severity={importInfo.severity} sx={{ mt: 1 }} onClose={() => setImportInfo(null)}>
              {importInfo.text}
              {importInfo.warnings.map((w) => (
                <Typography key={w} variant="body2" component="div">
                  {w}
                </Typography>
              ))}
            </Alert>
          )}
          {readSupplier && !d.partyId && d.partyType === 'SUPPLIER' && businessId && (
            <Button variant="outlined" sx={{ mt: 1, minHeight: 44 }} onClick={() => setAddingParty(true)}>
              {translate('{ad} için tedarikçi kartı aç', { ad: readSupplier.name })}
            </Button>
          )}
          {incomingId && (
            <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
              {translate('Kaydedince gelen e-Fatura bu faturaya bağlanır ve aktarılmış sayılır.')}
            </Typography>
          )}
          <ErrorAlert error={importError} />
        </Box>
      )}

      {money ? (
        <>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
            <MoneyField
              label={d.kind === 'COLLECTION' ? translate('Tutar (tahsil edilen)') : translate('Tutar (ödenen)')}
              value={d.amount}
              onChange={(v) => (settlementOn ? changeSplit('amount', v) : set({ amount: v }))}
              required
              fullWidth
              helperText={settlementOn ? translate('Kasaya / bankaya giren tutar.') : undefined}
            />
            {choice.field}
          </Stack>
          <Box role="group" aria-label={translate('İskonto')}>
            <FormControlLabel
              control={<Checkbox checked={!!d.settlementOn} onChange={(e) => set({ settlementOn: e.target.checked, ...(e.target.checked ? {} : { settlementDiscount: '', settlementRate: '' }) })} />}
              label={d.kind === 'COLLECTION' ? translate('İskonto yap (müşterinin borcundan düşülür)') : translate('Alınan iskonto (tedarikçiye borcumuzdan düşülür)')}
            />
            {settlementOn && (
              <Stack spacing={1.5} sx={{ mt: 1 }}>
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField
                    size="small"
                    label={translate('İskonto oranı (%)')}
                    value={shownRate || (rateHint !== null ? String(rateHint).replace('.', ',') : '')}
                    onChange={(e) => changeSplit('rate', e.target.value)}
                    disabled={selectedOpen === null}
                    helperText={selectedOpen === null ? translate('Oran için aşağıdan açık fatura seçin.') : translate('Seçilen açık tutar {tutar}', { tutar: fmtMoney(selectedOpen) })}
                    fullWidth
                    slotProps={{ htmlInput: { inputMode: 'decimal', maxLength: 6 } }}
                  />
                  <MoneyField label={translate('İskonto tutarı')} value={d.settlementDiscount ?? ''} onChange={(v) => changeSplit('discount', v)} fullWidth />
                </Stack>
                <Typography variant="body2" color="text.secondary" role="status">
                  {d.kind === 'COLLECTION' ? translate('Tahsil edilen {tutar} + iskonto {iskonto} = hesaptan kapanan {kapanan}', { tutar: fmtMoney(amount), iskonto: fmtMoney(settlementDiscount), kapanan: fmtMoney(closing) }) : translate('Ödenen {tutar} + iskonto {iskonto} = hesaptan kapanan {kapanan}', { tutar: fmtMoney(amount), iskonto: fmtMoney(settlementDiscount), kapanan: fmtMoney(closing) })}
                </Typography>
                {d.kind === 'COLLECTION' ? (
                  <TextField
                    select
                    size="small"
                    label={translate('İskonto gider kategorisi')}
                    disabled={!readCategories && keptCategory}
                    value={d.expenseCategoryId} error={categoryBlocked && !categories.isPending}
                    onChange={(e) => set({ expenseCategoryId: e.target.value })}
                    helperText={categoryWarning ?? translate('Onaylanınca verilen iskonto bu kategoriye gider olarak yazılır; onay kalkınca silinir.')}
                  >
                    <MenuItem value="">{translate('Hazır &quot;İskonto&quot; kategorisi')}</MenuItem>
                    {categoryOption}
                    {activeCategories.map((c) => (
                      <MenuItem key={c.id} value={c.id}>
                        {c.name}
                      </MenuItem>
                    ))}
                  </TextField>
                ) : (
                  <Typography variant="caption" color="text.secondary">
                    {translate('Alınan iskonto gelir olarak yazılmaz; yalnızca tedarikçiye olan borcu kapatır.')}
                  </Typography>
                )}
              </Stack>
            )}
          </Box>
          {d.partyId && (
            <Box role="group" aria-label={translate('Fatura eşleme')}>
              <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
                <Typography variant="subtitle2">{translate('Açık faturalarla eşle')}</Typography>
                <Button size="small" onClick={autoAllocate} disabled={!closing || !(open.data?.items.length ?? 0)}>
                  {translate('Eski vadeden başlayarak dağıt')}
                </Button>
              </Stack>
              {open.data && open.data.items.length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  {translate('Bu carinin açık faturası yok. Belge bakiyeden düşer; sonradan bir faturayla eşleyebilirsiniz.')}
                </Typography>
              )}
              {(open.data?.items ?? []).map((o) => (
                <Stack key={o.id} direction="row" spacing={2} alignItems="center" sx={{ py: 0.5 }}>
                  <Box sx={{ flex: 1, minWidth: 0 }}>
                    <Typography variant="body2" noWrap>
                      {o.documentNo} · {fmtDate(o.documentDate)}
                    </Typography>
                    <Typography variant="caption" color={o.overdue ? 'error' : 'text.secondary'}>
                      {translate('Açık')}{' '}{fmtMoney(o.open)}
                      {o.dueDate ? ` · ${translate('vade {tarih}', { tarih: fmtDate(o.dueDate) })}${o.overdue ? ` (${translate('geçti')})` : ''}` : ''}
                    </Typography>
                  </Box>
                  <MoneyField
                    label={translate('Ayrılan')}
                    value={d.allocations[o.id] ?? ''}
                    onChange={(v) => set({ allocations: { ...d.allocations, [o.id]: v } })}
                    sx={{ width: 150 }}
                    slotProps={{ htmlInput: { 'aria-label': translate('{documentNo} faturasına ayrılan tutar', { documentNo: o.documentNo }) } }}
                  />
                </Stack>
              ))}
              {closing > 0 && (
                <Typography variant="body2" color={allocated > closing ? 'error' : 'text.secondary'} sx={{ mt: 1 }}>
                  {translate('Faturalara ayrılan {ayrilan} · boşta kalan {kalan}', { ayrilan: fmtMoney(allocated), kalan: fmtMoney(Math.max(0, closing - allocated)) })}
                </Typography>
              )}
              <ErrorAlert error={open.error} />
            </Box>
          )}
        </>
      ) : (
        <>
          <Divider />
          {stockOk && <ErrorAlert error={stockWarehouses.error} onRetry={() => void stockWarehouses.refetch()} />}
          {stockOk && (
            <TextField
              select
              size="small"
              label={translate('Stoğa giriş deposu')}
              value={d.stockWarehouseId}
              disabled={importing}
              slotProps={{ select: { readOnly: matching } }}
              error={warehouseBlocked && !stockWarehouses.isPending}
              onChange={(e) => {
                set({ stockWarehouseId: e.target.value });
                if (e.target.value && matchOk && d.lines.some((l) => !l.stockProductId && l.productName.trim())) void applyMatchesNow();
              }}
              helperText={warehouseBlocked ? (stockWarehouses.isPending ? translate('Yükleniyor…') : translate('Bu depo kullanılamıyor. Şubenin bir deposunu seçin veya stok girişini kaldırın.')) : translate('Seçerseniz fatura onaylanınca stok kartı bağlı kalemler bu depoya giriş olarak yazılır, son alış fiyatı güncellenir. Taslak fatura stoğa dokunmaz.')}
            >
              {warehouseMissing && <MenuItem disabled value={d.stockWarehouseId}>{stockWarehouses.isPending ? translate('Yükleniyor…') : translate('Depoyu yeniden seçin')}</MenuItem>}
              <MenuItem value="">{translate('Stoğa işleme')}</MenuItem>
              {branchWarehouses.map((w) => (
                <MenuItem key={w.id} value={w.id}>
                  {w.name}
                </MenuItem>
              ))}
            </TextField>
          )}
          <Box role="group" aria-label={translate('Kalemler|belge')}>
            {d.lines.map((l, i) => {
              const hint = hintOf(l.productName);
              const price = parsed[i].unitPrice;
              const net = price !== null && parsed[i].vatRate !== null && l.vatIncluded ? price / (1 + (parsed[i].vatRate as number) / 100) : price;
              const change = hint && net ? changePct(Math.round(net), hint.unitNet) : null;
              return (
                <Box key={l.key} sx={{ py: 1.25, borderBottom: '1px solid', borderColor: 'divider' }} role="group" aria-label={translate('{n}. kalem', { n: i + 1 })}>
                  {l.stockLinkCleared && !l.stockProductId && <Alert severity="warning" sx={{ mb: 1 }}>{translate('Ürün değiştiği için stok kartı bağlantısı kaldırıldı.')}</Alert>}
                  <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} alignItems={{ md: 'flex-start' }}>
                    <Autocomplete
                      freeSolo
                      size="small"
                      options={(hints.data?.items ?? []).map((h) => h.productName)}
                      inputValue={l.productName}
                      onInputChange={(_, v, reason) => {
                        const picked = reason !== 'input' && reason !== 'clear';
                        if (picked && !v) return;
                        const h = picked ? hintOf(v) : undefined;
                        // Öneriden seçilince birim, fiyat ve KDV son alıştan doldurulur.
                        setLine(l.key, h ? { productName: v, unit: h.unit, unitPrice: unitPriceInput(h.unitPrice), vatIncluded: h.vatIncluded, vat: h.vatGroupId && groupItems.some((g) => g.id === h.vatGroupId) ? `g:${h.vatGroupId}` : `r:${h.vatRate}` } : { productName: v });
                      }}
                      sx={{ flex: 3, minWidth: 180 }}
                      renderInput={(params) => <TextField {...params} label={translate('Ürün ya da hizmet')} required slotProps={{ htmlInput: { ...params.inputProps, maxLength: 160 } }} />}
                    />
                    <TextField size="small" label={translate('Miktar')} value={l.quantity} onChange={(e) => setLine(l.key, { quantity: e.target.value })} sx={{ flex: 1, minWidth: 80 }} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
                    <Autocomplete
                      freeSolo
                      size="small"
                      options={meta.data?.units ?? []}
                      inputValue={l.unit}
                      onInputChange={(_, v) => setLine(l.key, { unit: v })}
                      sx={{ flex: 1, minWidth: 100 }}
                      renderInput={(params) => <TextField {...params} label={translate('Birim')} slotProps={{ htmlInput: { ...params.inputProps, maxLength: 20 } }} />}
                    />
                    <MoneyField label={l.vatIncluded ? translate('Birim fiyat (KDV dahil)') : translate('Birim fiyat')} value={l.unitPrice} onChange={(v) => setLine(l.key, { unitPrice: v })} sx={{ flex: 1.5, minWidth: 130 }} />
                    <TextField select size="small" label={translate('KDV')} value={l.vat} onChange={(e) => setLine(l.key, { vat: e.target.value })} sx={{ flex: 1.5, minWidth: 130 }}>
                      {vatOptions(l).map((o) => (
                        <MenuItem key={o.value} value={o.value}>
                          {o.label}
                        </MenuItem>
                      ))}
                    </TextField>
                    <Box sx={{ flex: 1, minWidth: 110, textAlign: 'right', pt: 1 }}>
                      <Typography sx={NUM} aria-label={translate('{n}. kalem toplamı', { n: i + 1 })}>
                        {fmtMoney(calc.lines[i]?.total ?? 0)}
                      </Typography>
                    </Box>
                    <IconButton size="small" onClick={() => set({ lines: d.lines.filter((x) => x.key !== l.key) })} aria-label={translate('{n}. kalemi sil', { n: i + 1 })} disabled={d.lines.length === 1}>
                      <DeleteOutlineIcon fontSize="small" />
                    </IconButton>
                  </Stack>
                  <Stack direction="row" spacing={2} alignItems="center" useFlexGap flexWrap="wrap" sx={{ mt: 0.5 }}>
                    <Button size="small" onClick={() => setLine(l.key, { open: !l.open })} aria-expanded={l.open}>
                      {l.open ? translate('Ayrıntıyı gizle') : translate('İskonto, ÖTV, tevkifat, etiket')}
                    </Button>
                    {hint && (
                      <Typography variant="caption" color={change && change > 0 ? 'error' : 'text.secondary'}>
                        {translate('Son alış:')}{' '}{fmtMoney(hint.unitNet)} ({fmtDate(hint.date)}){change !== null ? ` · ${changeLabel(change)}` : ''}
                      </Typography>
                    )}
                  </Stack>
                  {stockOk && !warehouseBlocked && d.stockWarehouseId && (
                    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mt: 1 }} alignItems={{ md: 'center' }}>
                      <Box sx={{ flex: 3, minWidth: 200 }}>
                        <ProductPicker
                          products={stockProducts}
                          value={l.stockProductId}
                          onChange={(p) => setLine(l.key, { stockProductId: p?.id ?? '', stockUnitId: p ? (p.displayUnitId ?? p.unitId) : '' })}
                          label={translate('{n}. kalemin stok kartı', { n: i + 1 })}
                          fullWidth
                        />
                      </Box>
                      {(() => {
                        const card = stockProducts.find((p) => p.id === l.stockProductId);
                        const opts = card ? unitsOfFamily(stockUnits, card.family, card.displayUnitId ?? card.unitId) : [];
                        return (
                          <TextField select size="small" label={translate('Stok birimi')} value={opts.some((u) => u.id === l.stockUnitId) ? l.stockUnitId : ''} onChange={(e) => setLine(l.key, { stockUnitId: e.target.value })} disabled={!card} sx={{ flex: 1, minWidth: 110 }}>
                            {opts.map((u) => (
                              <MenuItem key={u.id} value={u.id}>
                                {u.abbreviation}
                              </MenuItem>
                            ))}
                          </TextField>
                        );
                      })()}
                      <Typography variant="caption" color="text.secondary" sx={{ flex: 2 }}>
                        {translate('Boş bırakılırsa bu kalem stoğa işlenmez.')}
                      </Typography>
                      {!l.stockProductId && l.productName.trim() && can(access, 'STOCK_MANAGE') && (
                        <Button size="small" onClick={() => setAddingCard(l.key)} aria-label={translate('{ad} için stok kartı aç', { ad: l.productName.trim() })} sx={{ minHeight: 44 }}>
                          {translate('Stok kartı aç')}
                        </Button>
                      )}
                    </Stack>
                  )}
                  {l.open && (
                    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mt: 1 }} alignItems={{ md: 'center' }}>
                      <MoneyField label={translate('Satır iskontosu')} value={l.discount} onChange={(v) => setLine(l.key, { discount: v })} sx={{ flex: 1 }} />
                      <MoneyField label={translate('ÖTV')} value={l.otv} onChange={(v) => setLine(l.key, { otv: v })} sx={{ flex: 1 }} />
                      <FormControlLabel control={<Checkbox checked={l.vatIncluded} onChange={(e) => setLine(l.key, { vatIncluded: e.target.checked })} />} label={translate('Fiyata KDV dahil')} />
                      <Box sx={{ flex: 2 }}>
                        <TagPicker businessId={businessId} kind={d.kind} value={l.tags} onChange={(tags) => setLine(l.key, { tags })} label={translate('Kalem etiketleri')} />
                      </Box>
                    </Stack>
                  )}
                  {l.open && d.kind !== 'DISPATCH' && parsed[i].vatRate !== null && (
                    <Stack direction={{ xs: 'column', md: 'row' }} spacing={1.5} sx={{ mt: 1.5 }} alignItems={{ md: 'flex-start' }}>
                      {parsed[i].vatRate ? (
                        <>
                          <TextField size="small" label={translate('Tevkifat kodu')} value={l.withholdingCode ?? ''} sx={{ flex: 1 }}
                            onChange={(e) => { const code = e.target.value.replace(/\D/g, '').slice(0, 3); setLine(l.key, { withholdingCode: code, ...(code.startsWith('8') ? { withholdingRate: '10' } : !code || l.withholdingRate === '10' ? { withholdingRate: '' } : {}) }); }}
                            slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-label': translate('{n}. kalem tevkifat kodu', { n: i + 1 }) } }} />
                          <TextField select size="small" label={translate('Tevkifat oranı')} value={l.withholdingRate ?? ''} sx={{ flex: 1 }} disabled={!l.withholdingCode}
                            onChange={(e) => setLine(l.key, { withholdingRate: e.target.value })}
                            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}>
                            <MenuItem value="">{translate('Tevkifat yok')}</MenuItem>
                            {(l.withholdingCode?.startsWith('8') ? [10] : [1, 2, 3, 4, 5, 6, 7, 8, 9]).map((n) => <MenuItem key={n} value={String(n)}>{n}/10</MenuItem>)}
                          </TextField>
                        </>
                      ) : (
                        <TextField size="small" label={translate('KDV istisna kodu')} value={l.exemptionCode ?? ''} sx={{ flex: 1 }}
                          onChange={(e) => setLine(l.key, { exemptionCode: e.target.value.replace(/\D/g, '').slice(0, 3) })}
                          slotProps={{ htmlInput: { inputMode: 'numeric', 'aria-label': translate('{n}. kalem istisna kodu', { n: i + 1 }) } }} />
                      )}
                      <Typography variant="caption" color="text.secondary" sx={{ flex: 2 }}>
                        {parsed[i].vatRate
                          ? translate('Oran, KDV’nin ne kadarını alıcının vergi dairesine yatıracağını gösterir. Kodu, oranı ve alt sınırı muhasebecinizle doğrulayın; burada denetlenmez.')
                          : translate('KDV’siz satışın gerekçesidir. Kodu muhasebecinizle doğrulayın; burada denetlenmez.')}
                      </Typography>
                    </Stack>
                  )}
                </Box>
              );
            })}
            <Button size="small" startIcon={<AddIcon />} sx={{ mt: 1 }} onClick={() => set({ lines: [...d.lines, emptyLine(d.lines[d.lines.length - 1]?.vat ?? 'r:20')] })} disabled={d.lines.length >= 200}>
              {translate('Kalem ekle')}
            </Button>
            {matchOk && !warehouseBlocked && d.stockWarehouseId && (
              <Button size="small" sx={{ mt: 1, ml: 1 }} disabled={!!pending || matching || importing} onClick={() => void applyMatchesNow()}>
                {translate('Eşleşmeleri uygula')}
              </Button>
            )}
            {/* Yeni sekmede açılır: yarım kalan fatura kaybolmasın. */}
            {matchOk && (
              <Button size="small" component="a" href={EBELGE_PATHS.matches} target="_blank" rel="noopener" endIcon={<OpenInNewIcon />} sx={{ mt: 1, ml: 1 }}>
                {translate('Kayıtlı eşleşmeler')}
              </Button>
            )}
          </Box>

          <Stack direction={{ xs: 'column', md: 'row' }} spacing={3} alignItems={{ md: 'flex-start' }}>
            <Stack spacing={2} sx={{ flex: 1 }}>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                <MoneyField label={translate('Fatura iskontosu')} value={d.discount} onChange={(v) => set({ discount: v })} fullWidth />
                <MoneyField label={translate('Kargo / nakliye')} value={d.shipping} onChange={(v) => set({ shipping: v })} fullWidth />
                <TextField size="small" label={translate('Kargo KDV (%)')} value={d.shippingVatRate} onChange={(e) => set({ shippingVatRate: e.target.value })} fullWidth slotProps={{ htmlInput: { inputMode: 'numeric', maxLength: 3 } }} />
              </Stack>
              <MoneyField label={translate('Yuvarlama farkı')} value={d.rounding} onChange={(v) => set({ rounding: v })} helperText={translate('Kâğıt faturadaki toplamla kuruş farkı varsa: en çok 1,00 TL, eksi olabilir.')} />
              {expenseOk && (
                <TextField
                  select
                  size="small"
                  label={translate('Gider kategorisi')}
                  disabled={!readCategories && keptCategory}
                  value={d.expenseCategoryId} error={categoryBlocked && !categories.isPending}
                  onChange={(e) => set({ expenseCategoryId: e.target.value })}
                  helperText={categoryWarning ?? translate('Seçerseniz fatura onaylanınca gider listesine de düşer. Seçmezseniz yalnızca cari bakiyeyi etkiler.')}
                >
                  <MenuItem value="">{translate('Gider kaydı açma')}</MenuItem>
                  {categoryOption}
                  {activeCategories.map((c) => (
                    <MenuItem key={c.id} value={c.id}>
                      {c.name}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            </Stack>
            <Box sx={{ minWidth: 280 }} role="region" aria-label={translate('Toplamlar')}>
              {(
                [
                  [translate('Ara toplam'), calc.subtotal],
                  ...(calc.lineDiscountTotal ? [[translate('Satır iskontoları (düşüldü)'), calc.lineDiscountTotal] as [string, number]] : []),
                  ...(calc.discount ? [[translate('Fatura iskontosu'), -calc.discount] as [string, number]] : []),
                  ...(calc.otvTotal ? [[translate('ÖTV'), calc.otvTotal] as [string, number]] : []),
                  ...(calc.shipping ? [[translate('Kargo'), calc.shipping] as [string, number]] : []),
                  ...calc.vatBreakdown.map((b) => [translate('KDV %{oran}', { oran: b.rate }), b.vat] as [string, number]),
                  ...(calc.withheldVat ? [[translate('Tevkif edilen KDV'), -calc.withheldVat] as [string, number]] : []),
                  ...(calc.rounding ? [[translate('Yuvarlama farkı'), calc.rounding] as [string, number]] : []),
                ] as [string, number][]
              ).map(([k, v]) => (
                <Stack key={k} direction="row" justifyContent="space-between" spacing={2} sx={{ py: 0.25 }}>
                  <Typography variant="body2" color="text.secondary">
                    {k}
                  </Typography>
                  <Typography variant="body2" sx={NUM}>
                    {fmtMoney(v)}
                  </Typography>
                </Stack>
              ))}
              <Divider sx={{ my: 0.75 }} />
              <Stack direction="row" justifyContent="space-between" spacing={2}>
                <Typography sx={{ fontWeight: 700 }}>{calc.withheldVat ? translate('Ödenecek tutar') : translate('Genel toplam')}</Typography>
                <Typography sx={{ ...NUM, fontWeight: 700 }} aria-label={calc.withheldVat ? translate('Ödenecek tutar') : translate('Genel toplam')}>
                  {fmtMoney(calc.grandTotal)}
                </Typography>
              </Stack>
            </Box>
          </Stack>
        </>
      )}

      <TagPicker businessId={businessId} kind={d.kind} value={d.tags} onChange={(tags) => set({ tags })} label={translate('Belge etiketleri')} />
      <TextField size="small" label={translate('Açıklama')} value={d.description} onChange={(e) => set({ description: e.target.value })} fullWidth multiline minRows={2} slotProps={{ htmlInput: { maxLength: 500 } }} />
      {invoice ? (
        <Documents ownerType="INVOICE" ownerId={invoice.id} documents={invoice.documents} canManage={invoice.can.edit} />
      ) : (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" alignItems="center">
          <Button component="label" size="small" variant="outlined">
            {translate('Belge dosyası seç')}
            <input type="file" hidden accept="image/png,image/jpeg,image/webp,application/pdf" aria-label={translate('Fatura dosyası')} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
          </Button>
          <Typography variant="body2" color="text.secondary" noWrap sx={{ minWidth: 0 }}>
            {file ? file.name : translate('İsteğe bağlı: görsel ya da PDF')}
          </Typography>
        </Stack>
      )}
      <Alert severity="info">{translate('Taslak ve onay bekleyen belge hiçbir bakiyeyi değiştirmez. Etkisi onaylanınca başlar.')}</Alert>
      {error && <Alert severity="error">{error}</Alert>}
      {categoryVisible && readCategories && <ErrorAlert error={categories.error} onRetry={() => void categories.refetch()} />}
      <ErrorAlert error={save.error ?? groups.error ?? hints.error} />
    </Stack>
  );
  const actions = (
    <>
      <Button onClick={close} disabled={save.isPending}>{translate('Vazgeç')}</Button>
      <Button onClick={() => submit(false)} disabled={saveBlocked}>
        {invoice && invoice.status === 'PENDING' ? translate('Kaydet') : translate('Taslak kaydet')}
      </Button>
      {(!invoice || invoice.status !== 'PENDING') && (
        <Button variant="contained" onClick={() => submit(true)} disabled={saveBlocked}>
          {translate('Kaydet ve onaya gönder')}
        </Button>
      )}
    </>
  );
  const leaveConfirm = (
    <>
    <ConfirmDialog
      open={!!replacing}
      title={translate('Okunan belge forma alınsın mı?')}
      text={translate('Yazdığınız taslağın yerine okunan belge gelir; yazdıklarınız kaybolur.')}
      confirmLabel={translate('Forma al')}
      danger
      onConfirm={() => {
        const id = replacing!;
        setReplacing(null);
        setStored(null);
        void openRead(id);
      }}
      onClose={() => setReplacing(null)}
    />
    <ConfirmDialog
      open={leaving}
      title={translate('Kaydedilmemiş değişiklikler var')}
      text={translate('Formu kapatırsanız yazdıklarınız kaybolur.')}
      confirmLabel={translate('Kaydetmeden kapat')}
      danger
      onConfirm={leave}
      onClose={() => setLeaving(false)}
    />
    </>
  );

  const cardLine = d.lines.find((l) => l.key === addingCard);
  const quickAdd = businessId && (
    <Suspense fallback={null}>
      {addingParty && readSupplier && (
        <PartyDialog party={null} role="SUPPLIER" businessId={businessId} initial={readSupplier} onClose={() => setAddingParty(false)} onSaved={(p) => { pickParty(p); setImportInfo((x) => x && { ...x, warnings: x.warnings.filter((w) => w !== supplierNote(readSupplier)) }); }} />
      )}
      {cardLine && (
        <ProductDialog
          product={null}
          businessId={businessId}
          initialName={cardLine.productName.trim()}
          onClose={(p) => {
            if (p) setLine(cardLine.key, { stockProductId: p.id, stockUnitId: p.displayUnit?.id ?? p.unit.id });
            setAddingCard(null);
          }}
        />
      )}
    </Suspense>
  );

  if (save.dialog) return save.dialog;
  if (page) {
    return (
      <>
        <PageHeader
          title={invoice ? translate('{kindLabel}: düzenle', { kindLabel }) : d.kind === 'SALES' ? translate('Yeni satış faturası') : d.kind === 'PURCHASE' ? translate('Yeni alış faturası') : translate('Yeni belge')}
          subtitle={translate('Taslak ve onay bekleyen belge hiçbir bakiyeyi değiştirmez.')}
        />
        <Card sx={{ p: { xs: 2, md: 3 } }} component="section" aria-label={translate('Belge formu')}>
          {body}
          <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 3 }}>
            {actions}
          </Stack>
        </Card>
        {leaveConfirm}
        {quickAdd}
      </>
    );
  }

  return (
    <>
      <Dialog open onClose={close} maxWidth="lg" fullWidth aria-labelledby="invoice-form-title">
        <DialogTitle id="invoice-form-title">{invoice ? translate('{tur}: düzenle', { tur: kindLabel }) : translate('Belge ekle')}</DialogTitle>
        <DialogContent>{body}</DialogContent>
        <DialogActions>{actions}</DialogActions>
      </Dialog>
      {leaveConfirm}
        {quickAdd}
    </>
  );
}
