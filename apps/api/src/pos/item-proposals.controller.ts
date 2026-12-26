import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';

import { Access } from '../access/access';
import { CurrentAccess, RequirePermission } from '../common/decorators';
import { ApproveItemProposalDto, CreateItemProposalDto, ItemProposalQueryDto, RejectItemProposalDto } from './item-proposals.dto';
import { PosItemProposalsService } from './item-proposals.service';

const Id = () => Param('id', new ParseUUIDPipe());

/** Şubenin ürün önerisi ve merkezin kararı. */
@Controller('pos/item-proposals')
@RequirePermission('POS_MANAGE')
export class PosItemProposalsController {
  constructor(private readonly proposals: PosItemProposalsService) {}

  @Get()
  list(@CurrentAccess() access: Access, @Query() q: ItemProposalQueryDto) {
    return this.proposals.list(access, q);
  }

  @Post()
  create(@CurrentAccess() access: Access, @Body() dto: CreateItemProposalDto) {
    return this.proposals.create(access, dto);
  }

  @Post(':id/withdraw')
  @HttpCode(200)
  withdraw(@CurrentAccess() access: Access, @Id() id: string) {
    return this.proposals.withdraw(access, id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  approve(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: ApproveItemProposalDto) {
    return this.proposals.approve(access, id, dto);
  }

  @Post(':id/reject')
  @HttpCode(200)
  reject(@CurrentAccess() access: Access, @Id() id: string, @Body() dto: RejectItemProposalDto) {
    return this.proposals.reject(access, id, dto);
  }
}
