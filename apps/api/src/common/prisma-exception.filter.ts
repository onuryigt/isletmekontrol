import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { DatabaseBusy } from '../db/pool';
import { tmsg } from '../i18n/msg';

/** Veritabanı hatalarını anlaşılır HTTP yanıtlarına çevirir. */
@Catch(Prisma.PrismaClientKnownRequestError, DatabaseBusy)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('PrismaExceptionFilter');

  catch(error: Prisma.PrismaClientKnownRequestError | DatabaseBusy, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (error instanceof DatabaseBusy) {
      this.logger.warn(`${error.message} ${(error.cause as Error | undefined)?.message ?? ''}`);
      res.status(HttpStatus.SERVICE_UNAVAILABLE).json({ statusCode: 503, code: 'BUSY', message: tmsg('Sistem şu an yoğun. Biraz sonra tekrar deneyin.') });
      return;
    }
    const map: Record<string, [number, string]> = {
      P2002: [HttpStatus.CONFLICT, tmsg('Bu kayıt zaten var.')],
      P2003: [HttpStatus.CONFLICT, tmsg('Kayıt başka kayıtlarla bağlantılı olduğu için bu işlem yapılamaz.')],
      P2025: [HttpStatus.NOT_FOUND, tmsg('Kayıt bulunamadı.')],
    };
    const known = map[error.code];
    // Beklenmeyen veritabanı hatası: günlüğe (ve hata takibine) yığın iziyle yazılır.
    if (!known) this.logger.error(`Veritabanı hatası ${error.code}: ${error.message}`, error.stack);
    const [status, message] = known ?? [HttpStatus.INTERNAL_SERVER_ERROR, tmsg('Beklenmeyen bir hata oluştu.')];
    res.status(status).json({ statusCode: status, message });
  }
}
