import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';

/** Veritabanı hatalarını anlaşılır HTTP yanıtlarına çevirir. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  catch(error: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    const map: Record<string, [number, string]> = {
      P2002: [HttpStatus.CONFLICT, 'Bu kayıt zaten var.'],
      P2003: [HttpStatus.CONFLICT, 'Kayıt başka kayıtlarla bağlantılı olduğu için bu işlem yapılamaz.'],
      P2025: [HttpStatus.NOT_FOUND, 'Kayıt bulunamadı.'],
    };
    const [status, message] = map[error.code] ?? [HttpStatus.INTERNAL_SERVER_ERROR, 'Beklenmeyen bir hata oluştu.'];
    res.status(status).json({ statusCode: status, message });
  }
}
