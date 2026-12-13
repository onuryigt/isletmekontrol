/** POS-1/POS-2: satış ekranı (POS modülü). Bkz. docs/pos-plan.md, docs/pos-1.md, docs/pos-2.md. */
import { PosCatalogService } from './catalog.service';
import { PosOptionsService } from './options.service';
import { PosPaymentMethodsService } from './payment-methods.service';
import { PosAdminController, PosTerminalController } from './pos.controller';
import { PosAuthService } from './pos-auth.service';
import { PosStaffService } from './staff.service';
import { PosTerminalsService } from './terminals.service';
import { PosTicketsService } from './tickets.service';

export const POS_CONTROLLERS = [PosAdminController, PosTerminalController];
export const POS_PROVIDERS = [PosAuthService, PosTerminalsService, PosStaffService, PosCatalogService, PosPaymentMethodsService, PosTicketsService, PosOptionsService];
