/** 55. aşama: e-Belge, fatura satırı eşleşmeleri ve belgeden okuma. */
import { LineMatchesService } from '../line-matches.service';
import { EInvoiceController } from './einvoice.controller';
import { InvoiceBatchController } from './invoice-batch.controller';
import { InvoiceBatchService } from './invoice-batch.service';
import { EINVOICE_PROVIDERS, einvoiceProvidersFromEnv } from './einvoice-provider';
import { EInvoiceService } from './einvoice.service';
import { INVOICE_READER, invoiceReaderFromEnv } from './invoice-reader';
import { AiInvoiceReader } from './ai-invoice-reader';
import { AiService } from '../../ai/ai.service';
import { AI_PROVIDER, AiProvider } from '../../ai/provider';

export const EBELGE_CONTROLLERS = [EInvoiceController, InvoiceBatchController];
export const EBELGE_PROVIDERS = [
  EInvoiceService,
  InvoiceBatchService,
  LineMatchesService,
  { provide: EINVOICE_PROVIDERS, useFactory: () => einvoiceProvidersFromEnv() },
  // 56. aşama: `INVOICE_READER_DRIVER=ai` yapay zekâ sağlayıcısını okuyucu olarak bağlar.
  {
    provide: INVOICE_READER,
    useFactory: (ai: AiService, provider: AiProvider) => invoiceReaderFromEnv(process.env, () => new AiInvoiceReader(ai, provider)),
    inject: [AiService, AI_PROVIDER],
  },
];
