/** 55. aşama: e-Belge, fatura satırı eşleşmeleri ve belgeden okuma. */
import { LineMatchesService } from '../line-matches.service';
import { EInvoiceController } from './einvoice.controller';
import { EINVOICE_PROVIDERS, einvoiceProvidersFromEnv } from './einvoice-provider';
import { EInvoiceService } from './einvoice.service';
import { INVOICE_READER, invoiceReaderFromEnv } from './invoice-reader';

export const EBELGE_CONTROLLERS = [EInvoiceController];
export const EBELGE_PROVIDERS = [
  EInvoiceService,
  LineMatchesService,
  { provide: EINVOICE_PROVIDERS, useFactory: () => einvoiceProvidersFromEnv() },
  { provide: INVOICE_READER, useFactory: () => invoiceReaderFromEnv() },
];
