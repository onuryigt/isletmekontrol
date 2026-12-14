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
// POS-5: kart terminali sürücüsü (CARD_TERMINAL_DRIVER=fake|none).
import { CARD_TERMINAL } from './card-terminal';
import { cardTerminalFromEnv } from './card-terminal-drivers';
// POS-5: panelden adisyon düzeltme ve ödeme raporları.
import { PosPanelTicketsController } from './panel-tickets.controller';
import { PosPanelTicketsService } from './panel-tickets.service';
import { PosPaymentReportsService } from './payment-reports.service';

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

export const POS_CONTROLLERS = [ApprovalPanelController, ApprovalTerminalController, TerminalAccessController, PosAdminController, PosTerminalController, PosCatalogToolsController, PosImagesController, PosOpsAdminController, PosOpsTerminalController, DeliveryAdminController, DeliveryTerminalController, QrController, PosPanelTicketsController];
export const POS_PROVIDERS = [RemoteApprovalService, ApprovalDevices, PosAuthService, PosTerminalsService, PosStaffService, PosCatalogService, PosPaymentMethodsService, PosTicketsService, PosOptionsService, PosEventsService, PosFloorAdminService, PosFloorTerminalService, PosProfilesService, PosCatalogToolsService, PosOpsService, OrdersService, DeliveryDrivers, DeliveryClock, QrService, PosPanelTicketsService, PosPaymentReportsService, { provide: CARD_TERMINAL, useFactory: () => cardTerminalFromEnv() }];

// POS-5: cari hesap, sadakatle ödeme ve personel puanı (satış ekranı, personel telefonu, panel, raporlar).
import { PosAccountsService } from './accounts.service';
import { MyStaffPointsController, PosPaymentExtrasTerminalController, PosStaffAccountReportsController, PosStaffPointsAdminController } from './staff-points.controller';
import { PosStaffAccountReportsService } from './pos5-reports.service';
import { PosStaffPointsService } from './staff-points.service';
// Rapor uçları genel `pos-admin/reports/:report` ucundan önce eşleşsin diye başa.
(POS_CONTROLLERS as unknown[]).unshift(PosStaffAccountReportsController);
(POS_CONTROLLERS as unknown[]).push(PosPaymentExtrasTerminalController, MyStaffPointsController, PosStaffPointsAdminController);
(POS_PROVIDERS as unknown[]).push(PosAccountsService, PosStaffPointsService, PosStaffAccountReportsService);
