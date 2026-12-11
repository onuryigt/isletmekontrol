import { Body, Controller, Get, HttpCode, Post, Req, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';

import { CurrentUserId, Public, UserOnly } from '../common/decorators';
import { AuthService } from './auth.service';
import { AcceptInvitationDto, CreateAccountDto, LoginDto, SignupDto } from './dto';

@Controller()
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly jwt: JwtService,
  ) {}

  @Public()
  @Post('auth/signup')
  signup(@Body() dto: SignupDto) {
    return this.auth.signup(dto);
  }

  @Public()
  @HttpCode(200)
  @Post('auth/login')
  login(@Body() dto: LoginDto) {
    return this.auth.login(dto);
  }

  @UserOnly()
  @Get('me')
  me(@CurrentUserId() userId: string) {
    return this.auth.me(userId);
  }

  @UserOnly()
  @Post('accounts')
  createAccount(@CurrentUserId() userId: string, @Body() dto: CreateAccountDto) {
    return this.auth.createAccount(userId, dto);
  }

  /** Giriş yapmadan da çağrılabilir; jeton varsa o kullanıcıyla katılır. */
  @Public()
  @HttpCode(200)
  @Post('invitations/accept')
  async accept(@Body() dto: AcceptInvitationDto, @Req() req: Request) {
    let userId: string | undefined;
    const header = req.headers.authorization;
    if (header?.startsWith('Bearer ')) {
      const payload = await this.jwt.verifyAsync<{ sub: string }>(header.slice(7)).catch(() => null);
      userId = payload?.sub;
      if (!userId) throw new UnauthorizedException();
    }
    return this.auth.acceptInvitation(dto, userId);
  }
}
