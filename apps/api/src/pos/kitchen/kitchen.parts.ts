/** POS-6 mutfak: istasyon, yönlendirme, gönderim, marş, KDS, numaratör, garson çağrısı. */
import type { Type } from '@nestjs/common';

import { PosBoardsService } from './boards.service';
import { PosKdsService } from './kds.service';
import { PosBoardController, PosKitchenAdminController, PosKitchenTerminalController } from './kitchen.controller';
import { PosKitchenEventsService } from './kitchen-events.service';
import { PosKitchenService } from './kitchen.service';
import { PosStationsService } from './stations.service';
import { PosWaiterCallsService } from './waiter-calls.service';

export const KITCHEN_CONTROLLERS: Type<unknown>[] = [PosKitchenAdminController, PosKitchenTerminalController, PosBoardController];
export const KITCHEN_PROVIDERS: Type<unknown>[] = [PosKitchenEventsService, PosKitchenService, PosStationsService, PosKdsService, PosBoardsService, PosWaiterCallsService];
