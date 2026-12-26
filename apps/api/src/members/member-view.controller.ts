/** Görüntüleme sekmesindeki "Görüntülemeyi bitir": görüntüleme jetonuyla çağrılır. */
import { Controller, ForbiddenException, HttpCode, Post, Req } from '@nestjs/common';

import { UserOnly } from '../common/decorators';
import { PlatformViewEnd } from '../platform/decorators';
import { MemberViewContext, MemberViewService } from './member-view.service';

@Controller('member-view')
export class MemberViewController {
  constructor(private readonly views: MemberViewService) {}

  @UserOnly()
  @PlatformViewEnd()
  @Post('end')
  @HttpCode(200)
  end(@Req() req: { memberView?: MemberViewContext }) {
    if (!req.memberView) throw new ForbiddenException('Açık bir görüntüleme yok.');
    return this.views.end(req.memberView);
  }
}
