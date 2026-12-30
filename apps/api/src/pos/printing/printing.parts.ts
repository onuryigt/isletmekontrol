/** POS-6 yazdırma: yazıcılar, kuyruk, köprü, cihaz komutları, çekmece. */
import type { Type } from '@nestjs/common';
import { PosBridgeController } from './bridge.controller';
import { PosBridgeRegistry } from './bridge-registry';
import { PosBridgeScaleService } from './bridge-scale.service';
import { PosBridgeService } from './bridge.service';
import { PosDeviceService } from './device.service';
import { PosDrawerService } from './drawer.service';
import { PosPrintQueueService } from './print-queue.service';
import { PosDrawerAdminController, PosPrintTerminalController } from './print-terminal.controller';
import { PosPrintTerminalService } from './print-terminal.service';
import { PosPrintersController } from './printers.controller';
import { PosPrintersService } from './printers.service';

export const PRINTING_CONTROLLERS: Type<unknown>[] = [PosBridgeController, PosPrintTerminalController, PosDrawerAdminController, PosPrintersController];
export const PRINTING_PROVIDERS: Type<unknown>[] = [PosBridgeRegistry, PosPrintQueueService, PosBridgeService, PosBridgeScaleService, PosDrawerService, PosDeviceService, PosPrintTerminalService, PosPrintersService];
