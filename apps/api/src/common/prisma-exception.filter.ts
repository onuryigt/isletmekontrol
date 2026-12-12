import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';

/** Veritabanı hatalarını anlaşılır HTTP yanıtlarına çevirir. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('PrismaExceptionFilter');

  catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const map: Record<string, [number, string]> = {
      P2002: [HttpStatus.CONFLICT, 'Bu kayıt zaten var.'],
      P2003: [HttpStatus.CONFLICT, 'Kayıt başka kayıtlarla bağlantılı olduğu için bu işlem yapılamaz.'],
      P2025: [HttpStatus.NOT_FOUND, 'Kayıt bulunamadı.'],
    };
    const known = map[error.code];
    // Beklenmeyen veritabanı hatası: günlüğe (ve hata takibine) yığın iziyle yazılır.
    if (!known) this.logger.error(`Veritabanı hatası ${error.code}: ${error.message}`, error.stack);
    const [status, message] = known ?? [HttpStatus.INTERNAL_SERVER_ERROR, 'Beklenmeyen bir hata oluştu.'];
    res.status(status).json({ statusCode: status, message });
  }
}
