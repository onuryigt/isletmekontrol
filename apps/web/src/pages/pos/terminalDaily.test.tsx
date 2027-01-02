import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import * as ts from 'typescript';
import { COUPON_REASON_ENGLISH, OPS_ERROR_ENGLISH, PAY_ERROR_ENGLISH } from '../../lib/opsErrorEnglish';
import { POS_PHRASES } from '../../lib/posPhrases';
import { OPTION_ENGLISH } from './offline/rebase';
import { CALL_NAMES, REASON_NAMES } from './reasonLabel';
import { SHARED_ENGLISH } from './sharedEnglish';
import { PRESET_ENGLISH } from './delivery/OrderForm';
import { CHANGE_NOTES, ITEM_STATUS, KITCHEN_CHANNELS } from './kds/kitchenText';
import { SplitPanel } from './payment/SplitPanel';
import { LanguageScope, personLabel, terminalDuration } from './terminalLanguage';
import { dailyLocales } from './terminalDaily';
import { translate } from './terminalWords';

const files = import.meta.glob<string>([
  './payment/PaymentScreen.tsx', './payment/SplitPanel.tsx', './payment/PaymentHistory.tsx', './payment/Keypad.tsx',
  './TableDialogs.tsx', './CustomerDialog.tsx', './TicketPanel.tsx', './CatalogPane.tsx', './FloorScreen.tsx', './TableContext.tsx', './ConnectionIndicator.tsx', './PosShell.tsx', './TicketOpsView.tsx', './ui.tsx',
  './OpsMenus.tsx', './DiscountDialog.tsx', './PromoDialogs.tsx', './TableMoveDialogs.tsx', './FloorMoves.tsx', './useTicketOps.tsx', './offline/opsUsage.ts', '../../lib/posTicketOps.ts',
  './OptionDialog.tsx', './OptionGroupSection.tsx', './SetMenuDialog.tsx', './ReasonDialog.tsx', './TicketsDrawer.tsx', './StockOutDialog.tsx', './GuestCountDialog.tsx', './TicketNoteDialog.tsx', './NoteEditor.tsx', './BulkLinesDialog.tsx', '../../lib/posOptions.ts', './HistoryScreen.tsx', './StatusScreens.tsx', './payment/paymentModel.ts', './payment/AccountPicker.tsx', './payment/CorporateCode.tsx', './payment/AccountsScreen.tsx',
  './payment/PendingPayments.tsx', './payment/StaffPurchase.tsx', './payment/LoyaltyPay.tsx', './payment/TerminalWait.tsx', './payment/RefundDialog.tsx', './payment/UnpaidDialog.tsx', './payment/ReasonPrompt.tsx', './DailyLimitDialog.tsx', './payment/usePayments.tsx', './WasteDialog.tsx', './RefundTicketMatches.tsx', './FloorHandover.tsx', './ConnectionPanel.tsx', './OfflineLayer.tsx', './BarcodeChoiceDialog.tsx', './OnScreenKeyboard.tsx', './GuestNameField.tsx', './QueuedBadge.tsx', './ConflictDialog.tsx', './offline/rebase.ts', './kds/TerminalKitchen.tsx', './kds/KdsPage.tsx', './kds/PreparationList.tsx', './kds/useKitchen.ts', './kds/kitchenText.ts', './delivery/DeliveryScreen.tsx', './delivery/OrderForm.tsx', './delivery/AddressBook.tsx', './delivery/CourierShifts.tsx', './delivery/MarketplaceSync.tsx', './delivery/CallBadge.tsx', './delivery/BusyState.tsx', './delivery/shared.tsx', './delivery/useDeliveryQuote.ts', './ApprovalDialog.tsx', './ApprovalCard.tsx', './FiscalTools.tsx',
], { eager: true, query: '?raw', import: 'default' });
const slots = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort().join();
const shown = ['aria-label', 'label', 'title', 'placeholder', 'helperText'];

/** `t('Türkçe', 'English')` çağrılarının İngilizceleri ve çağrı dışında kalan görünür metinler. */
function scan() {
  const keys = new Set<string>();
  const bare: string[] = [];
  for (const [file, code] of Object.entries(files)) {
    const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const literals = (node: ts.Node): void => {
      if (ts.isStringLiteralLike(node)) keys.add(node.text);
      else if (ts.isConditionalExpression(node)) { literals(node.whenTrue); literals(node.whenFalse); }
      else if (ts.isElementAccessExpression(node) && ts.isObjectLiteralExpression(node.expression))
        node.expression.properties.forEach(p => ts.isPropertyAssignment(p) && literals(p.initializer));
    };
    const word = (text: string) => {
      if (/\p{L}{3,}/u.test(text) && !['Esc', 'Enter', '0xxx xxx xx xx', '05xx xxx xx xx'].includes(text.trim())) bare.push(`${file}: ${text.trim()}`);
    };
    const visit = (node: ts.Node, visible: boolean): void => {
      if (ts.isCallExpression(node)) {
        if (ts.isIdentifier(node.expression) && ['t', 'tr', 'say', 'text'].includes(node.expression.text) && node.arguments.length >= 2) literals(node.arguments[1]);
        node.arguments.forEach(a => visit(a, false));
        return;
      }
      if (ts.isJsxText(node)) word(node.text);
      if (visible && (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node))) word(node.text);
      if (ts.isJsxAttribute(node)) {
        if (node.initializer) visit(node.initializer, shown.includes(node.name.getText(source)));
        return;
      }
      if (ts.isConditionalExpression(node)) {
        visit(node.condition, false); visit(node.whenTrue, visible); visit(node.whenFalse, visible);
        return;
      }
      ts.forEachChild(node, child => visit(child, visible && !ts.isElementAccessExpression(node)));
    };
    visit(source, false);
  }
  return { keys, bare };
}
const { keys, bare } = scan();
[...Object.values(ITEM_STATUS), ...Object.values(KITCHEN_CHANNELS)].forEach(([, name]) => keys.add(name));
[CHANGE_NOTES, PRESET_ENGLISH, CALL_NAMES, REASON_NAMES, OPS_ERROR_ENGLISH, PAY_ERROR_ENGLISH, COUPON_REASON_ENGLISH, OPTION_ENGLISH, POS_PHRASES, SHARED_ENGLISH].flatMap(names => Object.values<string | [string, string]>(names)).flat().forEach(name => keys.add(name));

it('günlük kasa ekranlarında terminalin diline bağlanmamış metin yok', () => {
  expect(bare).toEqual([]);
});

it.each(dailyLocales)('günlük kasa ekranlarının metinleri eksiksiz, yer tutucular yerinde (%s)', (language) => {
  expect(keys.size).toBeGreaterThan(200);
  for (const key of keys) {
    const text = translate(language, '<yok>', key);
    expect(text, key).not.toBe('<yok>');
    expect(slots(text), key).toBe(slots(key));
  }
});

it.each(['de', 'fr', 'ar', 'es'] as const)('ek dillerde karşılığı olmayan metin İngilizceye düşmez (%s)', (language) => {
  // İki dilde de aynı yazılan sözcükler.
  const shared = new Set(['Options', 'Details', 'Terminal', 'Page {n}', 'Optional', 'Optional · up to {max}', 'Tables', 'Sections', 'Total', 'Subtotal', 'Version', 'Internet', 'Promotion', 'promotion', 'Promotions', 'Coupon', 'Note', 'note', 'Status', 'Server', 'Person {n}', 'offline', 'Online', 'Offline', 'optional', 'Exact', '{h} h', '{h} h {m} min', '{n} min', 'pcs', 'Order', 'Links', 'Table', 'total {amount}', 'table {table}', 'Promotion / coupon', '{n} s', '{n} points', '{amount} available', 'Test', 'PIN', 'Cloud', 'OK', 'Error', 'Internet (site)', 'Portion: {portion}.', 'Z', 'ETTN', 'SMS', 'Hesap Kurye', 'MaxiJett', 'Mobile', 'version {n}', 'Urgent', 'Name', 'Standard', 'District', '+{n} min', 'Source', 'No', 'Station', 'Notifications']);
  expect([...keys].filter(key => /\p{L}/u.test(key) && translate(language, '', key) === key && !shared.has(key))).toEqual([]);
});

it('kişi payı kayda Türkçe adla gider, ekranda terminalin dilinde görünür', () => {
  localStorage.setItem('ik.pos.language', 'de');
  render(<LanguageScope.Provider value={{ id: '', languages: ['tr', 'de'] }}>
    <SplitPanel lines={[]} selection={new Map()} onToggle={() => {}} onQty={() => {}} onSelectAll={() => {}} onClear={() => {}} onSaveGroups={() => {}} onPayGroup={() => {}}
      split={{ mode: 'ITEMS', groups: [{ label: 'Kişi 2', amount: 50, paid: false, lines: [] }, { label: 'Ayşe', amount: 50, paid: true, lines: [] }] } as never} />
  </LanguageScope.Provider>);
  expect(screen.getByText('Ayşe')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Person 2: Anteil auswählen' })).toHaveTextContent('Auswählen');
  expect(screen.queryByText(/Kişi|Seç|Ödendi/)).toBeNull();
  localStorage.removeItem('ik.pos.language');
});

it('süre terminalin dilinde yazılır', () => {
  const de = (tr: string, en: string, vars?: Record<string, unknown>) =>
    translate('de', tr, en).replace(/\{(\w+)\}/g, (_, k: string) => String(vars?.[k]));
  expect(terminalDuration(de as never, 135)).toBe('2 Std. 15 Min.');
  expect(personLabel(de as never, 'Kişi 3')).toBe('Person 3');
  expect(personLabel(de as never, 'Kişi başı')).toBe('Kişi başı');
});
