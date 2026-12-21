/**
 * 51. aşama (pano, kabuk, rehberler ve yenilikler) denetleyici ve
 * servisleri. app.module.ts'e tek satırla eklenir.
 */
import { GuidesController } from './guides/guides.controller';
import { GuidesService } from './guides/guides.service';
import { ActivityService } from './overview/activity.service';
import { AttentionExtrasService } from './overview/attention-extras.service';
import { PanoController } from './overview/pano.controller';
import { PanoService } from './overview/pano.service';
import { PanoHomeService } from './overview/pano-home.service';
import { PlatformReleaseNotesController } from './release-notes/platform-release-notes.controller';
import { ReleaseNotesController } from './release-notes/release-notes.controller';
import { ReleaseNotesService } from './release-notes/release-notes.service';
import { SearchController } from './search/search.controller';
import { SearchService } from './search/search.service';

export const PHASE51_CONTROLLERS = [PanoController, SearchController, GuidesController, ReleaseNotesController, PlatformReleaseNotesController];
export const PHASE51_PROVIDERS = [PanoService, PanoHomeService, ActivityService, AttentionExtrasService, SearchService, GuidesService, ReleaseNotesService];
