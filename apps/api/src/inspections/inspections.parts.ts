import { DailySurveyController } from './daily-survey.controller';
import { DailySurveyService } from './daily-survey.service';
import { InspectionAppealsService } from './inspection-appeals.service';
import { InspectionLibraryService } from './inspection-library.service';
import { InspectionPhotoStorage } from './inspection-photo-storage';
import { InspectionResponsesService } from './inspection-responses.service';
import { InspectionReportsService } from './inspection-reports.service';
import { InspectionsController } from './inspections.controller';
import { InspectionsScheduler } from './inspections.scheduler';
import { InspectionsService } from './inspections.service';

/** Operasyon denetimi (44. aşama): app.module.ts bunları tek satırla ekler. */
export const INSPECTION_CONTROLLERS = [InspectionsController, DailySurveyController];
export const INSPECTION_PROVIDERS = [InspectionPhotoStorage, InspectionsService, InspectionAppealsService, InspectionResponsesService, InspectionLibraryService, InspectionReportsService, InspectionsScheduler, DailySurveyService];
