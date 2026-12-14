import { Injectable } from '@nestjs/common';

export interface FiscalReport {
  accountId: string;
  branchId: string;
  sessionId: string;
  day: string;
  total: number;
  receipts: number;
}

// POS-9 bu tek noktaya bağlanır. Aynı oturum için ikinci Z üretilmez.
export abstract class FiscalEnd {
  abstract close(report: FiscalReport): Promise<string>;
}

@Injectable()
export class MemoryFiscalEnd implements FiscalEnd {
  private readonly reports = new Map<string, string>();

  async close(report: FiscalReport) {
    const key = [report.accountId, report.branchId, report.sessionId].join('/');
    const number = this.reports.get(key) ?? 'DENEME-' + report.sessionId;
    this.reports.set(key, number);
    return number;
  }
}
