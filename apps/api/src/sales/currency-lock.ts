import { BadRequestException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import type { Tx } from '../db/prisma.service';
import { tmsg } from '../i18n/msg';
import { currencyCode } from './currency';

/** Satırın işletmesi hangi sütundan bulunur. */
const SCOPE = {
  business: 't.business_id = $B',
  branch: 't.branch_id IN (SELECT id FROM branches WHERE business_id = $B)',
  transfer: '$B IN (t.source_business_id, t.target_business_id)',
  // Avans ve maaş ödemesi kişiye yazılır; kişinin çalıştığı işletme ya da şubeden bulunur. Hiçbir birime bağlı
  // olmayan kişinin (hesap yetkilisi, birimden çıkarılan) kaydı hesabın bütün işletmelerinde sayılır.
  member: '(t.membership_id IN (SELECT membership_id FROM membership_units WHERE business_id = $B OR branch_id IN (SELECT id FROM branches WHERE business_id = $B)) OR NOT EXISTS (SELECT 1 FROM membership_units u WHERE u.membership_id = t.membership_id))',
  count: 't.session_id IN (SELECT id FROM count_sessions WHERE business_id = $B)',
  bonusPlan: 't.plan_id IN (SELECT id FROM bonus_plans WHERE business_id = $B)',
} as const;

/**
 * Tutarı birimiyle birlikte saklamayan para kayıtları. Birinde satır varken işletmenin birimi değişmez:
 * 90 liralık borç, kart bakiyesi ya da gider 90 avro sayılırdı. Silinen kayıt geri alınabildiği için sayılır.
 */
const LOCKS: { [table: string]: keyof typeof SCOPE | [keyof typeof SCOPE, string] } = {
  // Satış, kasa ve ödeme
  sales: 'business', pos_tickets: 'business', pos_refunds: 'business', pos_drawer_sessions: 'branch', pos_cash_movements: 'branch', pos_cash_diffs: 'business',
  pos_deliveries: 'branch', pos_courier_shifts: 'branch', pos_fiscal_documents: 'branch', pos_fiscal_orders: 'branch', mobile_payments: 'business', channel_settlements: 'branch',
  // Bağlantısı kesik kasanın bildirdiği, henüz işlenmemiş ödeme.
  pos_terminals: ['branch', 't.queue_payment_total <> 0'],
  // Cari, kart ve üye bakiyesi
  pos_account_entries: 'business', pos_balance_requests: 'business', corporate_meal_usages: 'business', pos_gift_card_entries: 'business', pos_gift_cards: ['business', 't.balance <> 0'],
  loyalty_transactions: 'business', loyalty_members: ['business', 't.balance <> 0'], loyalty_branch_wallets: ['branch', 't.balance <> 0'],
  pos_staff_point_txs: 'business', pos_staff_purchases: 'business',
  // Finans
  cash_closings: 'business', manual_revenues: 'business', expenses: 'business', recurring_costs: 'business', other_payments: 'business', ledger_invoices: 'business', ledger_payment_plans: 'business',
  ledger_payment_promises: 'business', cheques: 'business', fixed_assets: 'business', tax_calendar_entries: ['business', 't.amount IS NOT NULL OR t.paid_amount IS NOT NULL'],
  franchise_ledger_entries: 'branch', franchise_fee_bills: 'branch', bonus_shares: 'business', bonus_payouts: ['bonusPlan', 't.amount <> 0'], staff_ledger_entries: 'member',
  count_entries: ['count', 't.counted_amount IS NOT NULL OR t.opening_amount IS NOT NULL OR t.cash_out_total <> 0'],
  // Stok ve satın alma
  stock_entries: 'business', stock_movements: ['business', 't.unit_cost IS NOT NULL'], stock_cost_records: 'business', stock_transfers: 'transfer', stock_cuttings: 'business',
  production_work_orders: 'business', purchase_orders: 'business',
};

export const LOCKING_TABLES = Object.keys(LOCKS);

/** Tutar tuttuğu hâlde kilitlemeyen tablolar; yeni tablo eklenince `currency-lock.spec.ts` karar ister. */
export const FREE_TABLES = [
  // Kendi birimini saklar.
  'incoming_einvoices', 'bank_accounts', 'bank_statement_lines',
  // Fiyat, sınır ve hedef: kayıt değil ayardır, yeni birimle yeniden düzenlenir.
  'pos_menu_items', 'pos_menu_item_prices', 'pos_menu_price_schedules', 'pos_item_proposals', 'pos_price_version_items', 'pos_option_prices', 'pos_channel_prices', 'pos_label_prints', 'sale_price_changes',
  'supplier_prices', 'stock_products', 'stock_recipes', 'stock_settings', 'stock_product_request_rules', 'purchase_settings', 'supplier_delivery_schedules', 'finance_control_settings', 'sale_alert_settings',
  'branch_sales_targets', 'branch_revenue_budgets', 'expense_budgets', 'account_free_grants', 'pos_discounts', 'pos_promotions', 'pos_role_limits', 'pos_member_limits', 'pos_ops_policies', 'pos_staff_points', 'pos_delivery_zones', 'corporate_companies',
  'pos_gift_card_groups', 'loyalty_programs', 'franchise_fee_items',
  // Yukarıdaki kayıtlardan türer; tek başına oluşmaz.
  'pos_day_closes', 'pos_account_allocations', 'pos_approvals', 'pos_approval_requests', 'pos_cash_limit_breaches', 'pos_till_cash_alerts', 'pos_ticket_reviews', 'pos_accounting_runs', 'pos_accounting_transfers',
  'branch_sales_target_results', 'branch_sales_alerts', 'recurring_cost_occurrences', 'stock_daily_totals', 'stock_wastes', 'stock_counts', 'accounting_periods', 'vat_declaration_locks', 'mobile_payment_refunds',
  'bonus_share_tip_days', 'franchise_statement_acks', 'ledger_invoice_disputes', 'ledger_due_reminder_sends', 'invoice_read_items',
  // Üst kaydıyla birlikte doğar; üst kayıt zaten kilitler ya da yukarıda serbesttir.
  'sale_items', 'sale_payments', 'sale_removed_items', 'sale_void_payments', 'cash_closing_lines', 'ledger_invoice_lines', 'ledger_allocations', 'ledger_payment_plan_installments', 'ledger_statement_letters',
  'stock_entry_lines', 'stock_count_lines', 'stock_transfer_lines', 'stock_cutting_lines', 'incoming_einvoice_lines', 'pos_ticket_lines', 'pos_ticket_payments', 'pos_ticket_events', 'production_work_order_events',
  'purchase_order_lines', 'purchase_receipt_lines', 'purchase_invoice_line_links', 'bonus_share_lines', 'pos_gift_card_batches',
  // İşletmeye bağlı olmayan ayar: yeni birimle yeniden düzenlenir.
  'member_pay_rates', 'count_template_items', 'stock_recipe_options', 'stock_recipe_costs', 'pos_options', 'pos_set_menu_slot_items', 'pos_price_list_prices', 'sales_report_settings',
  // Roof POS aboneliği ve yapay zekâ hakkı: işletmenin parası değil.
  'payments', 'invoices', 'ai_credit_entries', 'ai_own_keys',
  // Para değil: kişi sayısı ve puan.
  'mobile_push_campaigns', 'inspection_survey_responses', 'pos_qr_feedback_answers', 'training_attempts',
];

/** İşletmede birimsiz saklanan bir para kaydı var mı. */
export async function hasMoneyRecords(tx: Tx, businessId: string): Promise<boolean> {
  const id = `'${businessId}'::uuid`;
  if (!/^'[0-9a-f-]{36}'::uuid$/i.test(id)) throw new Error('İşletme kimliği geçersiz.');
  const checks = Object.entries(LOCKS).map(([table, rule]) => {
    const [scope, only] = typeof rule === 'string' ? [rule] : rule;
    return `EXISTS (SELECT 1 FROM ${table} t WHERE ${SCOPE[scope].replaceAll('$B', id)}${only ? ` AND (${only})` : ''})`;
  });
  const [{ found }] = await tx.$queryRaw<{ found: boolean }[]>(Prisma.raw(`SELECT ${checks.join(' OR ')} AS found`));
  return found;
}

/**
 * Ekranların ve dökümlerin bir bölümü tutarı hâlâ lira yazar; hepsi bitene kadar işletme yalnız lirayla açılır.
 * `FOREIGN_BASE_CURRENCY=on` sınırı kaldırır. Önceden başka birimle açılmış işletme kendi biriminde
 * çalışmayı sürdürür; liraya da çevrilmez, yoksa tam o anda gelen ilk tahsilat eski tutarıyla lira sayılırdı.
 */
export function assertCurrencyOpen(next: string | undefined, current?: string) {
  if (!next || process.env.FOREIGN_BASE_CURRENCY === 'on' || currencyCode(next) === currencyCode(current ?? 'TRY')) return;
  throw new BadRequestException({ statusCode: 400, code: 'CURRENCY_CLOSED', message: tmsg('Yeni işletme şimdilik yalnız Türk lirasıyla açılır, açılmış işletmenin para birimi değişmez. Döviz tahsilatı ödeme ekranında açıktır.') });
}
