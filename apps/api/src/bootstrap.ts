import { INestApplication, ValidationPipe } from '@nestjs/common';

/** Uygulama ve testler aynı ayarlarla ayağa kalkar. */
export function configureApp(app: INestApplication) {
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.enableShutdownHooks();
  // Web arayüzü başka bir adresten sunuluyorsa izin verilen adresler
  // virgülle verilir. Aynı alan adı altında (ters vekil) gerekmez.
  const origins = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
  if (origins.length) {
    app.enableCors({ origin: origins, allowedHeaders: ['Authorization', 'Content-Type', 'X-Account-Id'] });
  }
  return app;
}
