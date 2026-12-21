import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import type { UploadedFile as Upload } from '../personnel/personnel-file-storage';
import { PersonnelUploadInterceptor } from '../personnel/personnel-upload.interceptor';
import { BranchDocumentScheduler, BranchFileStorage, NetworkDocumentsService } from './network-documents.service';
import {
  BranchDocumentDto,
  DispatchDto,
  DocumentQueryDto,
  FormatDto,
  LaunchCheckDto,
  LaunchDto,
  OpeningProjectDto,
  OpeningStepDto,
  ProfileDto,
  RangeQueryDto,
  RegionDto,
  StatusDto,
  TargetDto,
  UpdateBranchDocumentDto,
  UpdateLaunchDto,
  UpdateOpeningProjectDto,
  UpdateOpeningStepDto,
} from './network.dto';
import { NetworkService, ProductLaunchScheduler } from './network.service';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Genel merkez ağ yönetimi (kapanış turu, k-ag). Ayrıntılı yetki kuralları servistedir. */
@Controller('network')
@RequirePermission('BRANCH_VIEW')
export class NetworkController {
  constructor(
    private readonly svc: NetworkService,
    private readonly docs: NetworkDocumentsService,
  ) {}

  @Get('overview')
  overview(@CurrentAccess() a: Access) {
    return this.svc.overview(a);
  }

  @Post('regions')
  createRegion(@CurrentAccess() a: Access, @Body() dto: RegionDto) {
    return this.svc.saveRegion(a, null, dto);
  }

  @Put('regions/:id')
  updateRegion(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: RegionDto) {
    return this.svc.saveRegion(a, id, dto);
  }

  @Delete('regions/:id')
  archiveRegion(@CurrentAccess() a: Access, @Id() id: string) {
    return this.svc.archiveRegion(a, id);
  }

  @Post('formats')
  createFormat(@CurrentAccess() a: Access, @Body() dto: FormatDto) {
    return this.svc.saveFormat(a, null, dto);
  }

  @Put('formats/:id')
  updateFormat(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: FormatDto) {
    return this.svc.saveFormat(a, id, dto);
  }

  @Delete('formats/:id')
  archiveFormat(@CurrentAccess() a: Access, @Id() id: string) {
    return this.svc.archiveFormat(a, id);
  }

  @Put('branches/:branchId/profile')
  saveProfile(@CurrentAccess() a: Access, @Id('branchId') branchId: string, @Body() dto: ProfileDto) {
    return this.svc.saveProfile(a, branchId, dto);
  }

  @Post('branches/:branchId/status')
  changeStatus(@CurrentAccess() a: Access, @Id('branchId') branchId: string, @Body() dto: StatusDto) {
    return this.svc.changeStatus(a, branchId, dto);
  }

  @Get('branches/:branchId/status-history')
  statusHistory(@CurrentAccess() a: Access, @Id('branchId') branchId: string) {
    return this.svc.statusHistory(a, branchId);
  }

  @Get('region-sales')
  @RequirePermission('SALES_VIEW')
  regionSales(@CurrentAccess() a: Access, @Query() q: RangeQueryDto) {
    return this.svc.regionSales(a, q);
  }

  @Post('target-preview')
  @HttpCode(200)
  preview(@CurrentAccess() a: Access, @Body() dto: TargetDto) {
    return this.svc.previewTarget(a, dto);
  }

  // Açılış projeleri
  @Get('openings')
  async openings(@CurrentAccess() a: Access) {
    await this.svc.syncProjectTasks(a);
    return this.svc.projects(a);
  }

  @Post('openings')
  createOpening(@CurrentAccess() a: Access, @Body() dto: OpeningProjectDto) {
    return this.svc.createProject(a, dto);
  }

  @Patch('openings/:id')
  updateOpening(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: UpdateOpeningProjectDto) {
    return this.svc.updateProject(a, id, dto);
  }

  @Post('openings/:id/steps')
  addStep(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: OpeningStepDto) {
    return this.svc.addStep(a, id, dto);
  }

  @Patch('openings/:id/steps/:stepId')
  updateStep(@CurrentAccess() a: Access, @Id() id: string, @Id('stepId') stepId: string, @Body() dto: UpdateOpeningStepDto) {
    return this.svc.updateStep(a, id, stepId, dto);
  }

  @Delete('openings/:id/steps/:stepId')
  removeStep(@CurrentAccess() a: Access, @Id() id: string, @Id('stepId') stepId: string) {
    return this.svc.removeStep(a, id, stepId);
  }

  @Post('openings/:id/steps/:stepId/task')
  stepToTask(@CurrentAccess() a: Access, @Id() id: string, @Id('stepId') stepId: string) {
    return this.svc.stepToTask(a, id, stepId);
  }

  // Şube belgeleri
  @Get('documents')
  documents(@CurrentAccess() a: Access, @Query() q: DocumentQueryDto) {
    return this.docs.list(a, q);
  }

  @Post('documents')
  createDocument(@CurrentAccess() a: Access, @Body() dto: BranchDocumentDto) {
    return this.docs.create(a, dto);
  }

  @Patch('documents/:id')
  updateDocument(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: UpdateBranchDocumentDto) {
    return this.docs.update(a, id, dto);
  }

  @Delete('documents/:id')
  removeDocument(@CurrentAccess() a: Access, @Id() id: string) {
    return this.docs.remove(a, id);
  }

  @Post('documents/:id/file')
  @UseInterceptors(PersonnelUploadInterceptor)
  setFile(@CurrentAccess() a: Access, @Id() id: string, @UploadedFile() file: Upload | undefined) {
    return this.docs.setFile(a, id, file);
  }

  @Get('documents/:id/file')
  async file(@CurrentAccess() a: Access, @Id() id: string, @Res() res: Response) {
    const f = await this.docs.file(a, id);
    res.setHeader('Content-Type', f.mimeType);
    res.setHeader('Content-Length', String(f.data.length));
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.fileName)}`);
    res.end(f.data);
  }

  // Ürün lansmanı
  @Get('launches')
  launches(@CurrentAccess() a: Access) {
    return this.svc.launches(a);
  }

  @Get('launch-items')
  launchItems(@CurrentAccess() a: Access) {
    return this.svc.launchItems(a);
  }

  @Post('launches')
  createLaunch(@CurrentAccess() a: Access, @Body() dto: LaunchDto) {
    return this.svc.createLaunch(a, dto);
  }

  @Patch('launches/:id')
  updateLaunch(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: UpdateLaunchDto) {
    return this.svc.updateLaunch(a, id, dto);
  }

  /** Lansmanı hedef şubelerde kasada satışa açar. */
  @Post('launches/:id/live')
  @HttpCode(200)
  launchLive(@CurrentAccess() a: Access, @Id() id: string) {
    return this.svc.launchLive(a, id);
  }

  /** Satışa açmayı geri alır; kasa eski hâline döner. */
  @Post('launches/:id/revert')
  @HttpCode(200)
  launchRevert(@CurrentAccess() a: Access, @Id() id: string) {
    return this.svc.launchRevert(a, id);
  }

  @Post('launches/:id/branches')
  addLaunchBranches(@CurrentAccess() a: Access, @Id() id: string, @Body() dto: TargetDto) {
    return this.svc.addLaunchBranches(a, id, dto);
  }

  @Put('launches/:id/branches/:branchId/checks')
  setCheck(@CurrentAccess() a: Access, @Id() id: string, @Id('branchId') branchId: string, @Body() dto: LaunchCheckDto) {
    return this.svc.setLaunchCheck(a, id, branchId, dto.item, dto.done);
  }

  // Çok şubeye görev
  @Get('dispatches')
  dispatches(@CurrentAccess() a: Access) {
    return this.svc.dispatches(a);
  }

  @Post('dispatches')
  @RequirePermission('TASK_MANAGE')
  dispatch(@CurrentAccess() a: Access, @Body() dto: DispatchDto) {
    return this.svc.dispatch(a, dto);
  }

  @Post('dispatches/:id/remind')
  @RequirePermission('TASK_MANAGE')
  @HttpCode(200)
  remind(@CurrentAccess() a: Access, @Id() id: string) {
    return this.svc.remindDispatch(a, id);
  }
}

/** Şube seçicisinde bölge kırılımı: yetki istemez, yalnız görülen şubeler. */
@Controller('network-branch-regions')
export class NetworkBranchRegionsController {
  constructor(private readonly svc: NetworkService) {}

  @Get()
  list(@CurrentAccess() a: Access) {
    return this.svc.branchRegions(a);
  }
}

export const NETWORK_CONTROLLERS = [NetworkController, NetworkBranchRegionsController];
export const NETWORK_PROVIDERS = [NetworkService, NetworkDocumentsService, BranchFileStorage, BranchDocumentScheduler, ProductLaunchScheduler];
