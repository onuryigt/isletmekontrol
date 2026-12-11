import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';

import { AccessService } from './access/access.service';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { BusinessesController } from './businesses/businesses.controller';
import { BusinessesService } from './businesses/businesses.service';
import { AuthGuard } from './common/auth.guard';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';
import { PrismaService } from './db/prisma.service';
import { MembersController } from './members/members.controller';
import { MembersService } from './members/members.service';
import { RolesController } from './roles/roles.controller';
import { RolesService } from './roles/roles.service';

function jwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('JWT_SECRET en az 32 karakter olmalı.');
  }
  return secret;
}

@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      useFactory: () => ({
        secret: jwtSecret(),
        signOptions: { expiresIn: Number(process.env.JWT_TTL_SECONDS ?? 3600) },
      }),
    }),
  ],
  controllers: [AuthController, BusinessesController, RolesController, MembersController],
  providers: [
    PrismaService,
    AccessService,
    AuthService,
    BusinessesService,
    RolesService,
    MembersService,
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: PrismaExceptionFilter },
  ],
})
export class AppModule {}
