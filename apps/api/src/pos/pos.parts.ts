/** POS-1/POS-1b/POS-2/POS-2b/POS-3/POS-4: satış ekranı (POS modülü). Bkz. docs/pos-plan.md, docs/pos-1.md, docs/pos-2.md. */
import { PosCatalogService } from './catalog.service';
import { PosCatalogToolsController, PosImagesController } from './catalog-tools.controller';
import { PosCatalogToolsService } from './catalog-tools.service';
import { PosOptionsService } from './options.service';
import { PosPaymentMethodsService } from './payment-methods.service';
import { PosAdminController, PosTerminalController } from './pos.controller';
import { PosAuthService } from './pos-auth.service';
import { PosStaffService } from './staff.service';
import { PosTerminalsService } from './terminals.service';
import { PosTicketsService } from './tickets.service';
import { PosEventsService } from './events.service';
import { PosFloorAdminService } from './floor-admin.service';
import { PosFloorTerminalService } from './floor-terminal.service';
import { PosProfilesService } from './profiles.service';
import { PosOpsAdminController, PosOpsTerminalController } from './ops.controller';
import { PosOpsService } from './ops-admin.service';
import { PosD1aAdminController, PosD1aTerminalController } from './d1a.controller';
import { PosDailyLimitsService } from './daily-limits.service';
import { PosReceiptsService } from './receipts.service';

import { DeliveryAdminController, DeliveryTerminalController } from './delivery/delivery.controller';
import { OrdersService } from './delivery/orders.service';
import { DeliveryDrivers } from './delivery/drivers';
import { DeliveryClock } from './delivery/dispatch';
import { QrController } from './qr/qr.controller';
import { QrService } from './qr/qr.service';
import { ApprovalPanelController, ApprovalTerminalController } from './remote-approval.controller';
import { RemoteApprovalService } from './remote-approval.service';
import { ApprovalDevices } from './remote-policy';
import { TerminalAccessController } from './terminal-access.controller';

export const POS_CONTROLLERS = [ApprovalPanelController, ApprovalTerminalController, TerminalAccessController, PosAdminController, PosTerminalController, PosCatalogToolsController, PosImagesController, PosOpsAdminController, PosOpsTerminalController, DeliveryAdminController, DeliveryTerminalController, QrController, PosD1aTerminalController, PosD1aAdminController];
export const POS_PROVIDERS = [RemoteApprovalService, ApprovalDevices, PosAuthService, PosTerminalsService, PosStaffService, PosCatalogService, PosPaymentMethodsService, PosTicketsService, PosOptionsService, PosEventsService, PosFloorAdminService, PosFloorTerminalService, PosProfilesService, PosCatalogToolsService, PosOpsService, OrdersService, DeliveryDrivers, DeliveryClock, QrService, PosReceiptsService, PosDailyLimitsService];
