import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, StreamableFile } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { AgentFaultsQueryDto, AgentListQueryDto, AgentSetupDto, PauseSourceDto, SourceEventsQueryDto } from './agent.dto';
import { PosAgentsService } from './agents.service';

/** Kasa bağlantı merkezi: yerel ajan, olay günlüğü ve kaynak duraklatma (52. aşama). */
@Controller('pos-hub')
@RequirePermission('POS_HUB_MANAGE')
export class PosAgentsController {
  constructor(private readonly agents: PosAgentsService) {}

  @Get('events')
  events(@CurrentAccess() access: Access, @Query() q: SourceEventsQueryDto) {
    return this.agents.events(access, q);
  }

  @Get('error-guide')
  guide() {
    return this.agents.guide();
  }

  @Post('sources/:id/pause')
  @HttpCode(200)
  pause(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string, @Body() dto: PauseSourceDto) {
    return this.agents.pause(access, id, dto.reason);
  }

  @Post('sources/:id/resume')
  @HttpCode(200)
  resume(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.agents.resume(access, id);
  }

  @Get('agents')
  list(@CurrentAccess() access: Access, @Query() q: AgentListQueryDto) {
    return this.agents.agents(access, q.sourceId);
  }

  @Post('agents/setup')
  setup(@CurrentAccess() access: Access, @Body() dto: AgentSetupDto) {
    return this.agents.setup(access, dto);
  }

  @Get('agents/package')
  pkg(@CurrentAccess() access: Access) {
    const zip = this.agents.package(access);
    return new StreamableFile(zip, { type: 'application/zip', disposition: 'attachment; filename="kasa-ajani.zip"', length: zip.length });
  }

  /** u-merkez F12: ajan arıza kayıtları ve şube bazında arıza özeti. */
  @Get('faults')
  faults(@CurrentAccess() access: Access, @Query() q: AgentFaultsQueryDto) {
    return this.agents.faults(access, q);
  }

  @Delete('agents/:id')
  remove(@CurrentAccess() access: Access, @Param('id', ParseUUIDPipe) id: string) {
    return this.agents.removeAgent(access, id);
  }
}
