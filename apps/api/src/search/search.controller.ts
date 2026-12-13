import { Controller, Get, Query } from '@nestjs/common';
import { IsOptional, IsString, MaxLength } from 'class-validator';

import { Access } from '../access/access';
import { CurrentAccess } from '../common/decorators';
import { RateLimit } from '../common/rate-limit';
import { SearchService } from './search.service';

export class SearchQueryDto {
  @IsOptional() @IsString() @MaxLength(120) q?: string;
}

/** Komut paletinin kayıt araması: `GET /search?q=` (en az 2 karakter). */
@Controller('search')
export class SearchController {
  constructor(private readonly search: SearchService) {}

  @Get()
  @RateLimit({ name: 'search', limit: 120, windowSec: 60, by: ['user'] })
  find(@CurrentAccess() access: Access, @Query() q: SearchQueryDto) {
    return this.search.search(access, q.q);
  }
}
