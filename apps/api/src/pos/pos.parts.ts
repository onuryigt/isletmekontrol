import { MarketplaceClock } from './delivery/marketplace-clock';
import { PlatformPosHealthController } from '../platform/pos-health.controller';
import { DeliveryGrantController, PlatformDeliverySettingsController } from '../platform/delivery-settings.controller';
import { PlatformAiController } from '../platform/ai-settings.controller';
/** POS-1/POS-1b/POS-2/POS-2b/POS-3/POS-4/POS-10a: satış ekranı (POS modülü). Bkz. docs/pos-plan.md, docs/pos-1.md, docs/pos-2.md. */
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
import { PosOptionExtrasController } from './options-extra.controller';
import { PosOptionPricesService } from './option-prices.service';
import { PosOptionRecipesService } from './option-recipes.service';
import { PosOpsAdminController, PosOpsTerminalController } from './ops.controller';
import { PosOpsService } from './ops-admin.service';
// POS-5: kart terminali sürücüsü (CARD_TERMINAL_DRIVER=fake|none).
import { CARD_TERMINAL } from './card-terminal';
import { cardTerminalFromEnv } from './card-terminal-drivers';
// POS-5: panelden adisyon düzeltme ve ödeme raporları.
import { PosPanelTicketsController } from './panel-tickets.controller';
import { PosPanelTicketsService } from './panel-tickets.service';
import { PosPaymentReportsService } from './payment-reports.service';
import { PosCatalogD1bController } from './catalog-d1b.controller';
import { PosCatalogD1bService } from './catalog-d1b.service';
import { PosD1aAdminController, PosD1aTerminalController } from './d1a.controller';
import { PosDailyLimitsService } from './daily-limits.service';
import { PosReceiptsService } from './receipts.service';
import { PosApprovalsService } from './ops-approvals.service';
import { PosPromoAdminController, PosPromoTerminalController } from './promo.controller';
import { PosCouponCodesService } from './coupon-codes.service';
import { PosPromoService } from './promo-admin';
// POS-6 (docs/pos-6.md): her parça kendi dosyasında.
import { KITCHEN_CONTROLLERS, KITCHEN_PROVIDERS } from './kitchen/kitchen.parts';
import { PRINTING_CONTROLLERS, PRINTING_PROVIDERS } from './printing/printing.parts';
import { RECEIPTS_CONTROLLERS, RECEIPTS_PROVIDERS } from './printing/receipts.parts';

import { PlatformRolloutController, TerminalRolloutController } from '../platform/pos-rollout.controller';
import { ReadinessController } from './onboarding/readiness.controller';
import { OnboardingAiController } from './onboarding/ai.controller';
import { OnboardingApplyController } from './onboarding/apply.controller';
import { OnboardingLinkController } from './onboarding/link.controller';
import { LegacyCustomersController } from './delivery/legacy.controller';
import { CustomerTypesController } from './delivery/customer-types';
import { DeliveryAdminController, DeliveryPlatformsController, DeliveryTerminalController } from './delivery/delivery.controller';
import { OrdersService } from './delivery/orders.service';
import { DeliveryDrivers } from './delivery/drivers';
import { ChannelRequestLog } from './delivery/channel-requests';
import { DeliveryClock } from './delivery/dispatch';
import { QrController } from './qr/qr.controller';
import { PosComplaintsController } from './complaints/complaints.controller';
import { QrService } from './qr/qr.service';
import { ApprovalPanelController, ApprovalTerminalController } from './remote-approval.controller';
import { RemoteApprovalService } from './remote-approval.service';
import { ApprovalDevices } from './remote-policy';
import { TerminalAccessController } from './terminal-access.controller';
import { LostSalesService } from './lost-sales.service';
import { NewItemService } from './new-item.service';
import { TableFitController } from './table-fit.controller';
import { TableFitService } from './table-fit.service';
import { PriceEffectService } from './price-effect.service';
import { PosStockOutAdminService } from './stock-out-admin.service';
// POS-10a: çevrimdışı kuyruk (docs/pos-cevrimdisi.md).
import { PosOfflineController } from './offline.controller';
import { PosOfflineService } from './offline.service';

export const POS_CONTROLLERS = [PlatformPosHealthController, DeliveryGrantController, PlatformDeliverySettingsController, PlatformAiController, ApprovalPanelController, ApprovalTerminalController, TerminalAccessController, PosAdminController, PosTerminalController, TableFitController, PosCatalogToolsController, PosImagesController, PosPromoAdminController, PosPromoTerminalController, PosOpsAdminController, PosOpsTerminalController, ...KITCHEN_CONTROLLERS, ...PRINTING_CONTROLLERS, ...RECEIPTS_CONTROLLERS, PlatformRolloutController, TerminalRolloutController, ReadinessController, OnboardingAiController, OnboardingApplyController, OnboardingLinkController, LegacyCustomersController, CustomerTypesController, DeliveryAdminController, DeliveryPlatformsController, DeliveryTerminalController, QrController, PosD1aTerminalController, PosD1aAdminController, PosCatalogD1bController, PosOptionExtrasController, PosPanelTicketsController, PosOfflineController, PosComplaintsController];
export const POS_PROVIDERS = [RemoteApprovalService, ApprovalDevices, PosAuthService, PosTerminalsService, PosStaffService, PosCatalogService, PosPaymentMethodsService, PosTicketsService, PosOptionsService, PosEventsService, PosFloorAdminService, PosFloorTerminalService, PosProfilesService, PosCatalogToolsService, PosOpsService, PosApprovalsService, PosPromoService, PosCouponCodesService, ...KITCHEN_PROVIDERS, ...PRINTING_PROVIDERS, ...RECEIPTS_PROVIDERS, OrdersService, DeliveryDrivers, ChannelRequestLog, DeliveryClock, MarketplaceClock, QrService, PosReceiptsService, PosDailyLimitsService, PosStockOutAdminService, LostSalesService, PriceEffectService, NewItemService, TableFitService, PosCatalogD1bService, PosOptionRecipesService, PosOptionPricesService, PosPanelTicketsService, PosPaymentReportsService, PosOfflineService, { provide: CARD_TERMINAL, useFactory: () => cardTerminalFromEnv() }];

// POS-5: cari hesap, sadakatle ödeme ve personel puanı (satış ekranı, personel telefonu, panel, raporlar).
import { PosAccountsService } from './accounts.service';
import { MyStaffPointsController, PosAccountsPanelController, PosPaymentExtrasTerminalController, PosStaffAccountReportsController, PosStaffPointsAdminController } from './staff-points.controller';
import { PosStaffAccountReportsService } from './pos5-reports.service';
import { PosStaffPointsService } from './staff-points.service';
// Rapor uçları genel `pos-admin/reports/:report` ucundan önce eşleşsin diye başa.
(POS_CONTROLLERS as unknown[]).unshift(PosStaffAccountReportsController);
(POS_CONTROLLERS as unknown[]).push(PosPaymentExtrasTerminalController, PosAccountsPanelController, MyStaffPointsController, PosStaffPointsAdminController);
(POS_PROVIDERS as unknown[]).push(PosAccountsService, PosStaffPointsService, PosStaffAccountReportsService);

// POS-9: ödeme, mutfak, paket ve uzaktan onay aynı mali kilide uyar.
import { FiscalPanel, FiscalTerminal } from './edocument/fiscal.controller';
import { FiscalService } from './edocument/fiscal.service';
import { FiscalTickets } from './edocument/fiscal-tickets';
import { SalesDocuments } from './edocument/documents';
import { MemoryOutgoing } from './edocument/drivers';
(POS_CONTROLLERS as unknown[]).push(FiscalPanel, FiscalTerminal);
// u-muhasebe A6: ileri tarihli KDV oranı değişikliği zamanlayıcısı.
import { TaxChangeScheduler } from './edocument/tax-change';
(POS_PROVIDERS as unknown[]).push(TaxChangeScheduler);
(POS_PROVIDERS as unknown[]).push(MemoryOutgoing, SalesDocuments, FiscalService, { provide: PosTicketsService, useClass: FiscalTickets });
import { FiscalOrders, FiscalPrintQueue } from './edocument/fiscal-links';
import { PosPrintQueueService } from './printing/print-queue.service';
(POS_PROVIDERS as unknown[]).push({ provide: OrdersService, useClass: FiscalOrders }, { provide: PosPrintQueueService, useClass: FiscalPrintQueue });
// Hugin Cloud Link: yazar kasa sunucuya bağlanıp satış emri çeker (docs/pos-yazarkasa.md).
import { HuginCloud } from './edocument/hugin-cloud';
import { HuginCloudController } from './edocument/hugin-cloud.controller';
(POS_CONTROLLERS as unknown[]).push(HuginCloudController);
(POS_PROVIDERS as unknown[]).push(HuginCloud);
// Yerel GMP3 yazar kasa (Hugin, Ingenico): emir kasanın köprüsünden cihaza gider (docs/pos-yazarkasa.md §6).
import { Gmp3Local } from './edocument/gmp3-local';
import { Gmp3LocalController } from './edocument/gmp3-local.controller';
(POS_CONTROLLERS as unknown[]).push(Gmp3LocalController);
(POS_PROVIDERS as unknown[]).push(Gmp3Local);

// POS-8 kasa vardiyası, X ve gün sonu
import { APP_INTERCEPTOR } from '@nestjs/core';
import { DrawerController, DrawerErrors, DrawerPanelController } from './drawer/drawer.controller';
import { DrawerService } from './drawer/drawer.service';
import { FiscalEnd } from './drawer/fiscal';
import { DrawerDayBackfill } from './drawer/day-backfill.service';
import { TillWarningScheduler } from './drawer/till-warning.scheduler';
import { TillAdminService } from './drawer/till-admin.service';
import { TillWarningService } from './drawer/till-warning.service';
import { OpenTicketNoticeService } from './drawer/open-ticket-notice.service';
import { TillCashService } from './drawer/till-cash.service';
import { CashLimitsController } from './cash-limits.controller';
import { CashLimitsService } from './cash-limits.service';
import { CurrencyRatesController } from './currency-rates.controller';
import { CentralBankRates } from './central-bank-rates';
import { CurrencyRatesScheduler } from './currency-rates.scheduler';
import { CurrencyRatesService } from './currency-rates.service';
import { PriceListsController } from './price-lists/price-lists.controller';
import { PriceListsService } from './price-lists/price-lists.service';
import { RevenueCentersController } from './revenue-centers/revenue-centers.controller';
import { RevenueCentersService } from './revenue-centers/revenue-centers.service';
import { BranchFavoriteController, BranchOrderController } from './branch-order/branch-order.controller';
import { BranchOrderService } from './branch-order/branch-order.service';
(POS_CONTROLLERS as unknown[]).push(DrawerController, DrawerPanelController, CashLimitsController, CurrencyRatesController, PriceListsController, RevenueCentersController, BranchOrderController, BranchFavoriteController);
(POS_PROVIDERS as unknown[]).push(DrawerService, FiscalEnd, DrawerDayBackfill, TillAdminService, TillWarningService, TillCashService, OpenTicketNoticeService, TillWarningScheduler, CashLimitsService, CentralBankRates, CurrencyRatesService, CurrencyRatesScheduler, PriceListsService, RevenueCentersService, BranchOrderService, { provide: APP_INTERCEPTOR, useClass: DrawerErrors });

// POS sadakat programı, kartlar ve ürün kuralları
import { PosLoyaltyController } from './pos-loyalty.controller';
(POS_CONTROLLERS as unknown[]).push(PosLoyaltyController);
import { LoyaltyEmailController, PosLoyaltyControlController } from './pos-loyalty-control.controller';
(POS_CONTROLLERS as unknown[]).push(PosLoyaltyControlController, LoyaltyEmailController);

import { MobilePosController } from './mobile.controller';
(POS_CONTROLLERS as unknown[]).push(MobilePosController);

import { LoyaltyJoinController } from './loyalty-join.controller';
(POS_CONTROLLERS as unknown[]).push(LoyaltyJoinController);

import { CallerAdminController, CallerController } from './delivery/caller.controller';
(POS_CONTROLLERS as unknown[]).push(CallerAdminController, CallerController);

import { Diagnostics, DiagnosticCodes } from '../observability/diagnostics';
import { DiagnosticsController } from '../platform/diagnostics.controller';
(POS_CONTROLLERS as unknown[]).push(DiagnosticsController);
(POS_PROVIDERS as unknown[]).push(Diagnostics, { provide: APP_INTERCEPTOR, useClass: DiagnosticCodes });

// Yerel merkez (docs/pos-cevrimdisi.md §23): ana kasa seçimi, şube sırrı, aktarım ucu.
import { PosHubAdminController, PosHubTerminalController } from './hub.controller';
import { PosHubService } from './hub.service';
(POS_CONTROLLERS as unknown[]).push(PosHubAdminController, PosHubTerminalController);
(POS_PROVIDERS as unknown[]).push(PosHubService);

// P1 (menü): panelden tükendi yönetimi (pano, kapatma sebebi, işletme özeti).
import { PosStockOutPanelController } from './stock-out-panel.controller';
(POS_CONTROLLERS as unknown[]).push(PosStockOutPanelController);

// P3 (menü): katalog toplu işlemleri ve panelden günlük satış sınırı.
import { PosCatalogBulkController } from './catalog-bulk.controller';
import { PosBranchResetService } from './branch-reset.service';
import { PosSuggestionFillService } from './suggestion-fill.service';
import { PosCatalogBulkEditService } from './catalog-bulk-edit.service';
import { PosCatalogBulkService } from './catalog-bulk.service';
(POS_CONTROLLERS as unknown[]).push(PosCatalogBulkController);
(POS_PROVIDERS as unknown[]).push(PosCatalogBulkService, PosCatalogBulkEditService, PosBranchResetService, PosSuggestionFillService);

// P5 (menü): Excel ile yeni ürün içe aktarma ve tam katalog dışa aktarımı.
import { PosCatalogImportController } from './catalog-import.controller';
import { PosCatalogImportService } from './catalog-import.service';
import { PosMenuSamplesService } from './menu-samples.service';
import { PosCatalogExportService } from './catalog-export.service';
(POS_CONTROLLERS as unknown[]).push(PosCatalogImportController);
(POS_PROVIDERS as unknown[]).push(PosCatalogImportService, PosCatalogExportService, PosMenuSamplesService);

// P2 (menü): fiyat versiyonları (taslak, yayın, zamanlama, etki analizi).
import { PosPriceVersionsController } from './price-versions.controller';
import { PosPriceVersionsService } from './price-versions.service';
(POS_CONTROLLERS as unknown[]).push(PosPriceVersionsController);
(POS_PROVIDERS as unknown[]).push(PosPriceVersionsService);

// Menü ve fiyat değişikliğini etkilenen şubeye bildirir; zamanı gelen fiyatı uygular.
import { MenuChangeNoticesService } from './menu-change-notices.service';
(POS_PROVIDERS as unknown[]).push(MenuChangeNoticesService);

// Şubenin merkeze ürün önerisi.
import { PosItemProposalsController } from './item-proposals.controller';
import { PosItemProposalsService } from './item-proposals.service';
(POS_CONTROLLERS as unknown[]).push(PosItemProposalsController);
(POS_PROVIDERS as unknown[]).push(PosItemProposalsService);

// qr2: QR geri bildirim formları (panel).
import { QrFeedbackController, QrFeedbackFormsController } from './qr/feedback-forms.controller';
(POS_CONTROLLERS as unknown[]).push(QrFeedbackFormsController, QrFeedbackController);

// qr2: şikâyet devri (genel merkez görünümü) ve süre aşımı zamanlayıcısı.
import { PosEscalatedComplaintsController } from './complaints/complaints.controller';
import { ComplaintClock } from './complaints/complaint-clock';
(POS_CONTROLLERS as unknown[]).push(PosEscalatedComplaintsController);
(POS_PROVIDERS as unknown[]).push(ComplaintClock);
// qr2: özel menü adresi, menü görünümleri ve basılı menü PDF'i.
import { QrMenuAdminController } from './qr/menu-admin.controller';
(POS_CONTROLLERS as unknown[]).push(QrMenuAdminController);
// Kioska özel ayarlar (panel).
import { KioskSettingsController } from './qr/kiosk-settings.controller';
(POS_CONTROLLERS as unknown[]).push(KioskSettingsController);
// Üye uygulamasındaki menünün şube ayarı (panel).
import { AppSettingsController } from './qr/app-settings.controller';
import { SalesCounterController } from './qr/sales-counter.controller';
(POS_CONTROLLERS as unknown[]).push(AppSettingsController, SalesCounterController);
// Ürün etiketleri (misafir menüsünde süzgeç).
import { ItemFieldsController, ItemFieldsService } from './item-fields';
import { ItemTagsController } from './qr/item-tags.controller';
import { ItemTagsService } from './qr/item-tags';
(POS_CONTROLLERS as unknown[]).push(ItemTagsController, ItemFieldsController);
(POS_PROVIDERS as unknown[]).push(ItemTagsService, ItemFieldsService);
// Kioskta üye girişi (kart kodu, SMS kodu).
import { KioskMembersController } from './qr/kiosk-members.controller';
import { KioskMembersService } from './qr/kiosk-members.service';
(POS_CONTROLLERS as unknown[]).push(KioskMembersController);
(POS_PROVIDERS as unknown[]).push(KioskMembersService);
// menu2 (M46): kataloğu temizleme (deneme verisi): önizleme ve uygulama.
import { PosCatalogResetController } from './catalog-reset.controller';
import { PosCatalogResetService } from './catalog-reset.service';
(POS_CONTROLLERS as unknown[]).push(PosCatalogResetController);
(POS_PROVIDERS as unknown[]).push(PosCatalogResetService);
// Muhasebe programına aktarım: ayar, ödeme yöntemi eşlemesi, saatlik ve elle aktarım (deneme sağlayıcısı).
import { PosAccountingController } from './accounting/accounting.controller';
import { PosAccountingService } from './accounting/accounting.service';
(POS_CONTROLLERS as unknown[]).push(PosAccountingController);
(POS_PROVIDERS as unknown[]).push(PosAccountingService);
// Anlaşmalı şirket / kurumsal yemek (cari hesap üstüne): panel ve satış ekranı uçları.
import { CorporatePanelController, CorporateTerminalController } from './corporate/corporate.controller';
import { CorporateService } from './corporate/corporate.service';
(POS_CONTROLLERS as unknown[]).push(CorporatePanelController, CorporateTerminalController);
(POS_PROVIDERS as unknown[]).push(CorporateService);

// Hediye ve ön ödemeli kart (docs/sozlesme/hediye-karti.md)
import { GiftCardPanelController, GiftCardTerminalController } from './gift-cards/gift-cards.controller';
import { GiftCardsService } from './gift-cards/gift-cards.service';
(POS_CONTROLLERS as unknown[]).push(GiftCardPanelController, GiftCardTerminalController);
(POS_PROVIDERS as unknown[]).push(GiftCardsService);

// Üstünlük turu (menü): ön izleme, şube fiyat matrisi, versiyon ulaşma durumu, seçenek satışları, zamanlı tükendi açılışı.
import { PosMenuInsightsController } from './menu-insights.controller';
import { PosMenuInsightsService } from './menu-insights.service';
import { PosStockOutReopenScheduler } from './stock-out-reopen.scheduler';
(POS_CONTROLLERS as unknown[]).push(PosMenuInsightsController);
(POS_PROVIDERS as unknown[]).push(PosMenuInsightsService, PosStockOutReopenScheduler);

// Terazi ürün dosyası (tartılı ürünlerin kod, ad ve kg fiyatı).
import { PosScaleExportController, PosScaleExportService } from './kitchen/scale-export';
(POS_CONTROLLERS as unknown[]).push(PosScaleExportController);
(POS_PROVIDERS as unknown[]).push(PosScaleExportService);

import { PosSetupController } from './setup/setup.controller';
import { PosSetupService } from './setup/setup.service';
(POS_CONTROLLERS as unknown[]).push(PosSetupController);
(POS_PROVIDERS as unknown[]).push(PosSetupService);

// Rezervasyon, bekleme listesi ve misafir kartı: panel ve kasa uçları.
import { OnlineReservationsController, ReservationsPanelController, ReservationsTerminalController } from './reservations/reservations.controller';
import { PreorderService } from './reservations/preorder';
import { OnlineReservationsService } from './reservations/online.service';
import { ReservationMailScheduler } from './reservations/mail.scheduler';
import { ReservationMailService } from './reservations/mail.service';
import { ReservationsService } from './reservations/reservations.service';
(POS_CONTROLLERS as unknown[]).push(ReservationsPanelController, ReservationsTerminalController, OnlineReservationsController);
(POS_PROVIDERS as unknown[]).push(PreorderService, ReservationsService, OnlineReservationsService, ReservationMailService, ReservationMailScheduler);

import { ItemPackagesController, ItemPackagesTerminalController } from './packages/packages.controller';
import { ItemPackagesService } from './packages/packages.service';
(POS_CONTROLLERS as unknown[]).push(ItemPackagesController, ItemPackagesTerminalController);
(POS_PROVIDERS as unknown[]).push(ItemPackagesService);

// ---- Kasadan üye açma ----
import { TerminalMembersController, TerminalMembersService } from './terminal-members';
(POS_CONTROLLERS as unknown[]).push(TerminalMembersController);
(POS_PROVIDERS as unknown[]).push(TerminalMembersService);
