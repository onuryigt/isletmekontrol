import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';
import { configureApp } from './bootstrap';
import { installDemoEgressGuard } from './common/demo-egress';
import { AppLogger } from './observability/app-logger';
import { ErrorReporter } from './observability/error-reporter';

async function main() {
  // Deneme kurulumunda dış bağlantı kapısı; her şeyden önce, başka ortamda etkisiz.
  installDemoEgressGuard();
  // Hata takibi yalnızca SENTRY_DSN verilmişse açık (docs/asama-14.md).
  const reporter = ErrorReporter.fromEnv();
  if (reporter) {
    // Çökme anında olay diske yazılır; yeniden açılışta gönderilir. Bu dinleyici
    // Node'un çökme davranışını değiştirmez.
    process.on('uncaughtExceptionMonitor', (err, origin) => reporter.captureCrashSync(err, origin));
    void reporter.sendSpooled();
  }
  const logger = AppLogger.fromEnv(reporter);
  const app = configureApp(await NestFactory.create(AppModule, { logger }));
  app.enableShutdownHooks(['SIGINT','SIGTERM']);
  const port = Number(process.env.PORT ?? 3000);
  if (process.env.POS_DEMO === 'local') await app.listen(port, '127.0.0.1');
  else await app.listen(port);
  logger.log(`API hazır (sürüm ${process.env.APP_RELEASE || 'bilinmiyor'}, hata takibi ${reporter ? 'açık' : 'kapalı'})`, 'Bootstrap');
}

void main();
