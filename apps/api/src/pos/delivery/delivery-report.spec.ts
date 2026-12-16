import 'reflect-metadata';
import { BadRequestException } from '@nestjs/common';
import { deliveryChannelCsv, deliveryReportRange } from './reports';

describe('delivery channel reporting range/export', () => {
  it('defaults to branch-local day and returns an end-exclusive timezone range', () => {
    const range = deliveryReportRange(undefined, undefined, 'Europe/Istanbul', new Date('2027-01-10T22:30:00.000Z'));
    expect(range.from).toBe('2027-01-11');
    expect(range.to).toBe('2027-01-11');
    expect(range.fromAt.toISOString()).toBe('2027-01-10T21:00:00.000Z');
    expect(range.until.toISOString()).toBe('2027-01-11T21:00:00.000Z');
  });
  it('uses next local midnight across daylight-saving changes', () => {
    const range = deliveryReportRange('2024-03-10', '2024-03-10', 'America/New_York');
    expect(range.fromAt.toISOString()).toBe('2024-03-10T05:00:00.000Z');
    expect(range.until.toISOString()).toBe('2024-03-11T04:00:00.000Z');
  });
  it('rejects malformed, reversed, and overlong date ranges', () => {
    expect(() => deliveryReportRange('2027-02-30', '2027-03-01', 'UTC')).toThrow(BadRequestException);
    expect(() => deliveryReportRange('2027-03-02', '2027-03-01', 'UTC')).toThrow(BadRequestException);
    expect(() => deliveryReportRange('2025-01-01', '2027-01-02', 'UTC')).toThrow(BadRequestException);
  });
  it('exports channel aggregates as formula-safe UTF-8 CSV', () => {
    const file = deliveryChannelCsv([{
      channel: '=HYPERLINK("x")', count: 1, shareBp: 10000, gross: 12000, commission: 0, net: 12000,
      profit: null, acceptSeconds: null, rejected: 0, cancelled: 0, cancelBp: 0,
    }], '2027-01-01', '2027-01-01');
    expect(file.filename).toBe('teslimat_kanal_2027-01-01_2027-01-01.csv');
    expect(file.body).toContain('\uFEFFKanal;Sipariş');
    expect(file.body).toContain("'=HYPERLINK(\"\"x\"\"")
  });
});
