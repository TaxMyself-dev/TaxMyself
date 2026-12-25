import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import * as admin from 'firebase-admin';

export interface SignupRequest extends Request {
  signupIdentity: { uid: string; email: string };
}

/** Bootstrap authentication: a Firebase user exists before the application profile.
 * MFA enrollment and email verification occur after this initial registration.
 * No impersonation or client-supplied identity is accepted here.
 */
@Injectable()
export class SignupAuthGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<SignupRequest>();
    if (request.headers['x-client-user-id']) {
      throw new ForbiddenException('Registration requires the account owner');
    }
    const match = /^Bearer ([^\s]+)$/.exec(request.headers.authorization ?? '');
    if (!match) throw new UnauthorizedException('Authentication required');
    try {
      const token = await admin.auth().verifyIdToken(match[1], true);
      if (!token.uid || !token.email) throw new Error('Missing registration identity');
      request.signupIdentity = { uid: token.uid, email: token.email };
      return true;
    } catch {
      throw new UnauthorizedException('Invalid registration identity');
    }
  }
}
