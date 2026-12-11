import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';

import { AccessService } from './access/access.service';
import { AuthController } from './auth/auth.controller';
import { BillingController } from './billing/billing.controller';
import { BillingService } from './billing/billing.service';
import { BILLING_PRICING } from './billing/branch-limit';
import { PAYMENT_PROVIDER, paymentProviderFromEnv } from './billing/payment-provider';
import { PHONE_VERIFIER, phoneVerifierFromEnv } from './trial/phone-verifier';
import { pricingFromEnv } from './billing/pricing';
import { RenewalScheduler } from './billing/renewal.scheduler';
import { AuthService } from './auth/auth.service';
import { PasswordResetService } from './auth/password-reset.service';
import { BusinessesController } from './businesses/businesses.controller';
import { BusinessesService } from './businesses/businesses.service';
import { AuthGuard } from './common/auth.guard';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';
import { TokenVerifier } from './common/token-verifier';
import { PrismaService } from './db/prisma.service';
import { MembersController } from './members/members.controller';
import { MembersService } from './members/members.service';
import { RolesController } from './roles/roles.controller';
import { RolesService } from './roles/roles.service';
import { MAIL_SENDER, mailSenderFromEnv } from './mail/mail';
import { WORKFORCE_CONTROLLERS, WORKFORCE_PROVIDERS } from './workforce/workforce.controller';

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
  controllers: [AuthController, BusinessesController, RolesController, MembersController, BillingController, ...WORKFORCE_CONTROLLERS],
  providers: [
    PrismaService,
    AccessService,
    AuthService,
    BusinessesService,
    RolesService,
    MembersService,
    TokenVerifier,
    PasswordResetService,
    BillingService,
    RenewalScheduler,
    ...WORKFORCE_PROVIDERS,
    { provide: BILLING_PRICING, useFactory: () => pricingFromEnv() },
    { provide: PAYMENT_PROVIDER, useFactory: () => paymentProviderFromEnv() },
    { provide: PHONE_VERIFIER, useFactory: () => phoneVerifierFromEnv() },
    { provide: MAIL_SENDER, useFactory: () => mailSenderFromEnv() },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_FILTER, useClass: PrismaExceptionFilter },
  ],
})
export class AppModule {}
