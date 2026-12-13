/** POS-6 yazdırma: yazıcılar, kuyruk, köprü, cihaz komutları, çekmece. */
import type { Type } from '@nestjs/common';
import { PosPrintQueueService } from './print-queue.service';

export const PRINTING_CONTROLLERS: Type<unknown>[] = [];
export const PRINTING_PROVIDERS: Type<unknown>[] = [PosPrintQueueService];
