import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthService, SESSION_COOKIE, type SessionClaims } from './auth.service';

/** Header the web client sends on every state-changing request (forces a CORS preflight). */
export const CSRF_HEADER = 'x-quittance-csrf';
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

type AuthedRequest = Request & { session?: SessionClaims };

@Injectable()
export class SessionGuard implements CanActivate {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const token: unknown = request.cookies?.[SESSION_COOKIE];
    if (typeof token !== 'string' || token.length === 0) {
      throw new UnauthorizedException('sign in required');
    }
    if (!SAFE_METHODS.has(request.method) && request.header(CSRF_HEADER) !== '1') {
      throw new ForbiddenException(`missing ${CSRF_HEADER} header`);
    }
    request.session = await this.auth.verifySession(token);
    return true;
  }
}

/** Injects the authenticated session; only valid on routes guarded by SessionGuard. */
export const Session = createParamDecorator((_data: unknown, context: ExecutionContext) => {
  const session = context.switchToHttp().getRequest<AuthedRequest>().session;
  if (!session) {
    throw new UnauthorizedException('sign in required');
  }
  return session;
});
