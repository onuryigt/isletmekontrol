import { ArgumentsHost, Catch, HttpStatus, Logger } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { DatabaseBusy } from '../db/pool';
import { currentRequestMeta } from '../db/request-context';
import { tmsg } from '../i18n/msg';
import { rejectedValue } from './unsaveable-value';

/** Veritabanı hatalarını anlaşılır HTTP yanıtlarına çevirir. */
@Catch(Prisma.PrismaClientKnownRequestError, Prisma.PrismaClientUnknownRequestError, Prisma.PrismaClientValidationError, DatabaseBusy)
export class PrismaExceptionFilter extends BaseExceptionFilter {
  private readonly logger = new Logger('PrismaExceptionFilter');

  catch(error: Prisma.PrismaClientKnownRequestError | Prisma.PrismaClientUnknownRequestError | Prisma.PrismaClientValidationError | DatabaseBusy, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (error instanceof DatabaseBusy) {
      this.logger.warn(`${error.message} ${(error.cause as Error | undefined)?.message ?? ''}`);
      res.status(HttpStatus.SERVICE_UNAVAILABLE).json({ statusCode: 503, code: 'BUSY', message: tmsg('Sistem şu an yoğun. Biraz sonra tekrar deneyin.') });
      return;
    }
    // Görüntüleme sırasında okurken yazmaya kalkan uç: veritabanı işlemi reddetti, hiçbir şey yazılmadı.
    const { readOnly, readOnlyCode } = currentRequestMeta();
    if (readOnly && /25006|read-only transaction/i.test(error.message)) {
      res.status(HttpStatus.FORBIDDEN).json({ statusCode: 403, code: readOnlyCode, message: tmsg('Salt okunur görüntüleme: değişiklik yapılamaz.') });
      return;
    }
    const map: Record<string, [number, string]> = {
      P2002: [HttpStatus.CONFLICT, tmsg('Bu kayıt zaten var.')],
      P2003: [HttpStatus.CONFLICT, tmsg('Kayıt başka kayıtlarla bağlantılı olduğu için bu işlem yapılamaz.')],
      P2025: [HttpStatus.NOT_FOUND, tmsg('Kayıt bulunamadı.')],
    };
    const known = error instanceof Prisma.PrismaClientKnownRequestError ? map[error.code] : undefined;
    const rejected = known ? null : rejectedValue(error, host.switchToHttp().getRequest<Request>());
    if (rejected) {
      this.logger.warn(`İstekteki değer kaydedilemedi: ${rejected.code} ${error.name}`);
      res.status(rejected.statusCode).json(rejected);
      return;
    }
    // Öteki hatalar Nest'in genel yanıtını ve günlüğünü alır.
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return super.catch(error, host);
    // Beklenmeyen veritabanı hatası: günlüğe (ve hata takibine) yığın iziyle yazılır.
    if (!known) this.logger.error(`Veritabanı hatası ${error.code}: ${error.message}`, error.stack);
    const [status, message] = known ?? [HttpStatus.INTERNAL_SERVER_ERROR, tmsg('Beklenmeyen bir hata oluştu.')];
    res.status(status).json({ statusCode: status, message });
  }
}
