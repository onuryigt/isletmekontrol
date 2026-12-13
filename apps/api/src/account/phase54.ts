/**
 * 54. aşamanın denetleyicileri ve servisleri tek yerde: app.module.ts
 * yalnızca bu iki listeyi yayar (paralel fazlarla çakışmayı azaltmak için).
 */
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { SessionsService } from './sessions.service';

export const PHASE54_CONTROLLERS = [AccountController];
export const PHASE54_PROVIDERS = [SessionsService, AccountService];
