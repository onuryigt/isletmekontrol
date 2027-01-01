import { CaseFilesService } from './case-files';
import { ClosingsService } from './closings.service';
import { BillJumpsService } from './bill-jumps.service';
import { DoubleExpensesService } from './double-expenses.service';
import { ExpenseBudgetsService } from './expense-budgets.service';
import { ExpensesService } from './expenses.service';
import { FinanceDocumentStorage } from './finance-document-storage';
import { FinanceReportsService } from './finance-reports.service';
import { FinanceSetupService } from './finance-setup.service';
import { FinanceController } from './finance.controller';
import { FinanceScheduler } from './finance.scheduler';
import { InvoiceEffects } from './invoice-effects';
import { InvoiceReturnsService } from './invoice-returns.service';
import { InvoicesService } from './invoices.service';
import { LedgerReportsService } from './ledger-reports.service';
import { LedgerSetupService } from './ledger-setup.service';
import { LedgerController } from './ledger.controller';
import { OtherPaymentsService } from './other-payments.service';
import { MissingInvoicesService } from './missing-invoices.service';
import { PartiesService } from './parties.service';
import { PartyImportController } from './party-import.controller';
import { InvoiceDisputesService } from './party-relations/invoice-disputes.service';
import { PartyRelationsController } from './party-relations/party-relations.controller';
import { PartyRelationsService } from './party-relations/party-relations.service';
import { RecurringCostsService } from './recurring.service';
import { StatementLinkController, StatementMailController } from './party-relations/statement-mail.controller';
import { StatementMailService } from './party-relations/statement-mail.service';
import { FinanceControlsController } from './controls/controls.controller';
import { DisputeMailService } from './party-relations/dispute-mail.service';
import { DisputeLinkController, DisputeMailController } from './party-relations/statement-mail.controller';
import { FinanceControlsService } from './controls/controls.service';

/** Gider ve kasa (47. aşama), cari ve fatura (48. aşama): app.module.ts bunları tek satırla ekler. */
export const FINANCE_CONTROLLERS = [FinanceController, LedgerController, PartyRelationsController, StatementMailController, StatementLinkController, PartyImportController, FinanceControlsController, DisputeMailController, DisputeLinkController];
export const FINANCE_PROVIDERS = [
  FinanceDocumentStorage,
  FinanceSetupService,
  ExpensesService,
  ExpenseBudgetsService,
  DoubleExpensesService,
  BillJumpsService,
  RecurringCostsService,
  OtherPaymentsService,
  ClosingsService,
  FinanceReportsService,
  FinanceScheduler,
  LedgerSetupService,
  PartiesService,
  InvoiceEffects,
  InvoicesService,
  MissingInvoicesService,
  InvoiceReturnsService,
  LedgerReportsService,
  PartyRelationsService,
  CaseFilesService,
  InvoiceDisputesService,
  StatementMailService,
  FinanceControlsService,
  DisputeMailService,
];
