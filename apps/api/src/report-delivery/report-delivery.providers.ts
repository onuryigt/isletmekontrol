import { AssistantBriefService } from './assistant-brief.service';
import { ReportFilesController, ReportSubscriptionsController } from './report-delivery.controller';
import { ReportDeliveryScheduler } from './report-delivery.scheduler';
import { ReportFileStorage } from './report-file-storage';
import { ReportFilesService } from './report-files.service';
import { ReportSubscriptionsService } from './report-subscriptions.service';

/** Rapor dosyaları ve e-posta abonelikleri (rapor3). */
export const REPORT_DELIVERY_CONTROLLERS = [ReportFilesController, ReportSubscriptionsController];
export const REPORT_DELIVERY_PROVIDERS = [AssistantBriefService, ReportFileStorage, ReportFilesService, ReportSubscriptionsService, ReportDeliveryScheduler];
