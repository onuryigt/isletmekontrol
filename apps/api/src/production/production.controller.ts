import { BadRequestException, Body, Controller, Get, HttpCode, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Access } from '../access/access';
import { AuditService } from '../audit/audit.service';
import { CurrentAccess } from '../common/decorators';
import { ExportFile } from '../stock/stock-products.service';
import { ProductionOrdersService } from './production-orders.service';
import { ProductionSetupService } from './production-setup.service';
import {
  ArchiveDto,
  BusinessQueryDto,
  CategoryDto,
  CompleteDto,
  CreateWorkOrderDto,
  DecideVersionDto,
  FromMenuDto,
  LineDto,
  LineQueryDto,
  PlanDto,
  PlanItemsDto,
  PlanQueryDto,
  PreviewQueryDto,
  RequirementQueryDto,
  ProposeVersionDto,
  ReasonDto,
  RecipeSettingsDto,
  RecipeStepsDto,
  RecordDto,
  RejectVersionDto,
  SkipStepDto,
  SuggestionsQueryDto,
  StepActionDto,
  UpdateCategoryDto,
  UpdateLineDto,
  WorkOrderNoteDto,
  WorkOrderQueryDto,
  MovePlanItemDto,
} from './production.dto';
import { requestLanguage } from '../i18n/language';

const Id = (name = 'id') => Param(name, new ParseUUIDPipe());

/** Üretim: reçete kategorileri ve sürümleri, hatlar, iş emirleri, plan (izin denetimi serviste). */
@Controller('production')
export class ProductionController {
  constructor(
    private readonly setup: ProductionSetupService,
    private readonly orders: ProductionOrdersService,
    private readonly audit: AuditService,
  ) {}

  private async send(access: Access, res: Response, report: string, file: ExportFile) {
    await this.audit.record({ accountId: access.accountId, userId: access.userId }, { action: 'report.exported', entityType: 'REPORT', entityId: report, meta: file.meta });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.end(file.body);
  }

  // --- Kategoriler ---

  @Get('categories')
  categories(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.setup.categories(access, q);
  }

  @Post('categories')
  createCategory(@CurrentAccess() access: Access, @Body() dto: CategoryDto) {
    return this.setup.createCategory(access, dto);
  }

  @Patch('categories/:id')
  updateCategory(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateCategoryDto) {
    return this.setup.updateCategory(access, id, dto);
  }

  @Post('categories/:id/archive')
  archiveCategory(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ArchiveDto) {
    return this.setup.archiveCategory(access, id, dto);
  }

  // --- Üretim reçeteleri ve sürümleri ---

  @Get('recipes')
  recipes(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.setup.recipes(access, q);
  }

  @Patch('recipes/:id')
  recipeSettings(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RecipeSettingsDto) {
    return this.setup.recipeSettings(access, id, dto);
  }

  @Get('recipes/:id/requirement')
  requirement(@CurrentAccess() access: Access, @Id() id: string, @Query() q: RequirementQueryDto) {
    if (q.quantity === undefined) throw new BadRequestException('Miktarı girin.');
    return this.orders.recipeRequirement(access, id, q.warehouseId, q.quantity);
  }

  @Put('recipes/:id/steps')
  setSteps(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RecipeStepsDto) {
    return this.setup.setSteps(access, id, dto);
  }

  @Get('recipes/from-menu/options')
  fromMenuOptions(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.setup.fromMenuOptions(access, q);
  }

  @Post('recipes/from-menu')
  fromMenu(@CurrentAccess() access: Access, @Body() dto: FromMenuDto) {
    return this.setup.fromMenu(access, dto);
  }

  @Get('recipes/:id/versions')
  versions(@CurrentAccess() access: Access, @Id() id: string) {
    return this.setup.versions(access, id);
  }

  @Post('recipes/:id/versions')
  propose(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ProposeVersionDto) {
    return this.setup.propose(access, id, dto);
  }

  @Get('versions/pending')
  pending(@CurrentAccess() access: Access, @Query() q: BusinessQueryDto) {
    return this.setup.pendingVersions(access, q);
  }

  @Post('versions/:id/approve')
  approve(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: DecideVersionDto) {
    return this.setup.approve(access, id, dto);
  }

  @Post('versions/:id/reject')
  reject(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RejectVersionDto) {
    return this.setup.reject(access, id, dto);
  }

  // --- Hatlar ---

  @Get('lines')
  lines(@CurrentAccess() access: Access, @Query() q: LineQueryDto) {
    return this.setup.lines(access, q);
  }

  @Post('lines')
  createLine(@CurrentAccess() access: Access, @Body() dto: LineDto) {
    return this.setup.createLine(access, dto);
  }

  @Patch('lines/:id')
  updateLine(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: UpdateLineDto) {
    return this.setup.updateLine(access, id, dto);
  }

  @Post('lines/:id/archive')
  archiveLine(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ArchiveDto) {
    return this.setup.archiveLine(access, id, dto);
  }

  // --- İş emirleri ---

  @Get('work-orders')
  list(@CurrentAccess() access: Access, @Query() q: WorkOrderQueryDto) {
    return this.orders.list(access, q);
  }

  @Get('work-orders/export')
  async export(@CurrentAccess() access: Access, @Query() q: WorkOrderQueryDto, @Res() res: Response) {
    await this.send(access, res, 'production-work-orders', await this.orders.export(access, q, await requestLanguage()));
  }

  @Get('suggestions')
  suggestions(@CurrentAccess() access: Access, @Query() q: SuggestionsQueryDto) {
    return this.orders.suggestions(access, q);
  }

  @Post('work-orders')
  create(@CurrentAccess() access: Access, @Body() dto: CreateWorkOrderDto) {
    return this.orders.create(access, dto);
  }

  @Get('work-orders/:id')
  detail(@CurrentAccess() access: Access, @Id() id: string) {
    return this.orders.detail(access, id);
  }

  @Get('work-orders/:id/preview')
  preview(@CurrentAccess() access: Access, @Id() id: string, @Query() q: PreviewQueryDto) {
    return this.orders.preview(access, id, q);
  }

  @Post('work-orders/:id/start')
  start(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: WorkOrderNoteDto) {
    return this.orders.start(access, id, dto);
  }

  @Post('work-orders/:id/stop')
  stop(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: WorkOrderNoteDto) {
    return this.orders.stop(access, id, dto);
  }

  @Post('work-orders/:id/record')
  record(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RecordDto) {
    return this.orders.record(access, id, dto);
  }

  @Post('work-orders/:id/complete')
  complete(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: CompleteDto) {
    return this.orders.complete(access, id, dto);
  }

  @Post('work-orders/:id/cancel')
  cancel(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.orders.cancel(access, id, dto);
  }

  @Post('work-orders/:id/steps/:stepNo/start')
  stepStart(@CurrentAccess() access: Access, @Id() id: string, @Param('stepNo', ParseIntPipe) stepNo: number, @Body() dto: StepActionDto) {
    return this.orders.step(access, id, stepNo, 'start', dto);
  }

  @Post('work-orders/:id/steps/:stepNo/done')
  stepDone(@CurrentAccess() access: Access, @Id() id: string, @Param('stepNo', ParseIntPipe) stepNo: number, @Body() dto: StepActionDto) {
    return this.orders.step(access, id, stepNo, 'done', dto);
  }

  @Post('work-orders/:id/steps/:stepNo/skip')
  stepSkip(@CurrentAccess() access: Access, @Id() id: string, @Param('stepNo', ParseIntPipe) stepNo: number, @Body() dto: SkipStepDto) {
    return this.orders.step(access, id, stepNo, 'skip', dto);
  }

  @Post('work-orders/:id/reverse')
  reverse(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.orders.reverse(access, id, dto);
  }

  // --- Plan ---

  @Get('plans')
  plans(@CurrentAccess() access: Access, @Query() q: PlanQueryDto) {
    return this.orders.plans(access, q);
  }

  @Post('plans')
  createPlan(@CurrentAccess() access: Access, @Body() dto: PlanDto) {
    return this.orders.createPlan(access, dto);
  }

  @Get('plans/:id')
  plan(@CurrentAccess() access: Access, @Id() id: string) {
    return this.orders.plan(access, id);
  }

  @Patch('plans/:id')
  updatePlan(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PlanDto) {
    return this.orders.updatePlan(access, id, dto);
  }

  @Put('plans/:id/items')
  setItems(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: PlanItemsDto) {
    return this.orders.setItems(access, id, dto);
  }

  @Post('plans/:id/items/:itemId/move')
  @HttpCode(200)
  movePlanItem(@CurrentAccess() access: Access, @Id() id: string, @Id('itemId') itemId: string, @Body() dto: MovePlanItemDto) {
    return this.orders.moveItem(access, id, itemId, dto);
  }

  @Post('plans/:id/lock')
  lock(@CurrentAccess() access: Access, @Id() id: string) {
    return this.orders.lockPlan(access, id);
  }

  @Post('plans/:id/unlock')
  unlock(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ReasonDto) {
    return this.orders.unlockPlan(access, id, dto);
  }
}
