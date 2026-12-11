import { INestApplication, ValidationPipe } from '@nestjs/common';

/** Uygulama ve testler aynı ayarlarla ayağa kalkar. */
export function configureApp(app: INestApplication) {
  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
  );
  app.enableShutdownHooks();
  return app;
}
