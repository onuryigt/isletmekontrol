import { ClosingsService } from './closings.service';
import { ExpensesService } from './expenses.service';
import { FinanceDocumentStorage } from './finance-document-storage';
import { FinanceReportsService } from './finance-reports.service';
import { FinanceSetupService } from './finance-setup.service';
import { FinanceController } from './finance.controller';
import { FinanceScheduler } from './finance.scheduler';
import { OtherPaymentsService } from './other-payments.service';
import { RecurringCostsService } from './recurring.service';

/** Gider ve kasa (47. aşama): app.module.ts bunları tek satırla ekler. */
export const FINANCE_CONTROLLERS = [FinanceController];
export const FINANCE_PROVIDERS = [
  FinanceDocumentStorage,
  FinanceSetupService,
  ExpensesService,
  RecurringCostsService,
  OtherPaymentsService,
  ClosingsService,
  FinanceReportsService,
  FinanceScheduler,
];
