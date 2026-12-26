import { ConsoleLogger, Logger } from '@nestjs/common';

import { requestMetaStorage } from '../db/request-context';
import { AppLogger, logLevelsFromEnv, useJsonLogs } from './app-logger';
import { ErrorReporter, ReportInput } from './error-reporter';
import { loggedPath } from './adres-maskesi';
import { resolveRequestId } from './request-log';

function fakeReporter() {
  const calls: ReportInput[] = [];
  const reporter = { capture: (i: ReportInput) => (calls.push(i), true) } as unknown as ErrorReporter;
  return { reporter, calls };
}

function captureOutput() {
  const out: string[] = [];
  const spies = [
    jest.spyOn(process.stdout, 'write').mockImplementation((c) => (out.push(String(c)), true)),
    jest.spyOn(process.stderr, 'write').mockImplementation((c) => (out.push(String(c)), true)),
  ];
  return { out, restore: () => spies.forEach((s) => s.mockRestore()) };
}

describe('günlük yazıcı', () => {
  it('ayarlar: seviye ve biçim', () => {
    expect(logLevelsFromEnv('warn')).toEqual(['fatal', 'error', 'warn']);
    expect(logLevelsFromEnv(undefined)).toEqual(['fatal', 'error', 'warn', 'log']);
    expect(logLevelsFromEnv('saçma')).toEqual(['fatal', 'error', 'warn', 'log']);
    expect(useJsonLogs({ NODE_ENV: 'production' })).toBe(true);
    expect(useJsonLogs({ NODE_ENV: 'production', LOG_FORMAT: 'text' })).toBe(false);
    expect(useJsonLogs({ LOG_FORMAT: 'json' })).toBe(true);
    expect(useJsonLogs({})).toBe(false);
  });

  it('JSON satırlarına istek no eklenir', () => {
    const { reporter } = fakeReporter();
    const logger = new AppLogger(reporter, { json: true, logLevels: logLevelsFromEnv('log') });
    const cap = captureOutput();
    try {
      requestMetaStorage.run({ requestId: 'istek-abcdefgh' }, () => logger.log('merhaba', 'Deneme'));
    } finally {
      cap.restore();
    }
    const line = JSON.parse(cap.out.join('').trim());
    expect(line).toMatchObject({ level: 'log', message: 'merhaba', context: 'Deneme', requestId: 'istek-abcdefgh' });
  });

  it('error kaydı hata takibine gider; Nest Logger üzerinden de (ExceptionsHandler gibi)', () => {
    const { reporter, calls } = fakeReporter();
    const logger = new AppLogger(reporter, { json: true, logLevels: logLevelsFromEnv('log') });
    const cap = captureOutput();
    try {
      Logger.overrideLogger(logger);
      const err = new Error('beklenmeyen');
      requestMetaStorage.run({ requestId: 'istek-12345678', method: 'GET', path: '/x' }, () => {
        new Logger('ExceptionsHandler').error(err.message, err.stack);
      });
      new Logger('PurgeScheduler').error('Silme çalışmadı: zaman aşımı');
      logger.error(new RangeError('nesne olarak'));
      logger.warn('uyarı takibe gitmez');
    } finally {
      Logger.overrideLogger(new ConsoleLogger());
      cap.restore();
    }
    expect(calls).toHaveLength(3);
    expect(calls[0]).toMatchObject({
      level: 'error',
      logger: 'ExceptionsHandler',
      message: 'beklenmeyen',
      request: { method: 'GET', path: '/x', requestId: 'istek-12345678' },
    });
    expect(calls[0].stack).toContain('Error: beklenmeyen');
    expect(calls[1]).toMatchObject({ logger: 'PurgeScheduler', message: 'Silme çalışmadı: zaman aşımı' });
    expect(calls[1].stack).toBeUndefined();
    expect(calls[2].error).toBeInstanceOf(RangeError);
  });

  it('takip kapalıyken (null) yalnızca yazar', () => {
    const logger = new AppLogger(null, { json: false, logLevels: logLevelsFromEnv('log') });
    const cap = captureOutput();
    try {
      expect(() => logger.error('x')).not.toThrow();
    } finally {
      cap.restore();
    }
  });

  it('istek no ve yol', () => {
    expect(resolveRequestId('istek-12345678')).toBe('istek-12345678');
    expect(resolveRequestId('kısa')).toMatch(/^[0-9a-f-]{36}$/);
    expect(resolveRequestId('<script>alert(1)</script>')).toMatch(/^[0-9a-f-]{36}$/);
    expect(loggedPath('/auth/reset?token=gizli#x')).toBe('/auth/reset');
    expect(loggedPath(undefined)).toBe('/');
  });
});
