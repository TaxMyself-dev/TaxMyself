import {
  Injectable,
  CanActivate,
  ExecutionContext,
  Logger,
  UnauthorizedException,
  ForbiddenException,
} from '@nestjs/common';
import { HOME_EXPENSE_CAPABILITY, homePreparationOnly } from './home-preparation';
import { Reflector } from '@nestjs/core';
import * as admin from 'firebase-admin';
import { Delegation, DelegationStatus, DelegationScope } from '../delegation/delegation.entity';
import { User } from '../users/user.entity';
import { UserRole } from '../enum';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AuthenticatedRequest } from 'src/interfaces/authenticated-request.interface';
import { REQUIRED_DELEGATION_SCOPE_KEY } from '../decorators/required-delegation-scope.decorator';
import { ALLOW_REPRESENTED_CLIENT_SUBMISSION_KEY } from '../decorators/allow-represented-client-submission.decorator';


@Injectable()
export class FirebaseAuthGuard implements CanActivate {
  private readonly logger = new Logger(FirebaseAuthGuard.name);

  constructor(
    @InjectRepository(Delegation)
    private readonly delegationRepository: Repository<Delegation>,
    @InjectRepository(User)
    private readonly userRepository: Repository<User>,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {

    //console.log("🔥 FirebaseAuthGuard triggered");

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>(); // ✅ Use the custom request type

    //console.log("👉 Headers received:", request.headers);

    // ✅ Extract the token from Authorization header
    const authHeader = request.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      this.logSecurityEvent('auth_missing_bearer_token', request);
      throw new UnauthorizedException('No valid authorization token provided');
    }

    //console.log("🔐 Authorization header:", authHeader);

    const token = authHeader.split(' ')[1]; // ✅ Extract only the token part

    // ✅ Validate the accountant's token and get Firebase UID
    const decodedToken = await this.validateToken(token, request);
    if (this.isMfaEnforcementEnabled() && !decodedToken.firebase?.sign_in_second_factor) {
      this.logSecurityEvent('auth_mfa_required_denied', request);
      throw new ForbiddenException({
        statusCode: 403,
        code: 'MFA_REQUIRED',
        message: 'נדרש אימות דו־שלבי כדי להמשיך',
      });
    }
    const authenticatedFirebaseId = decodedToken.uid;
    const businessNumberHeader = (request.headers['businessnumber'] as string | undefined);

    // ✅ Attach the authenticated user (agent) info.
    // actorFirebaseId always keeps the caller's OWN identity — impersonation
    // below swaps firebaseId but never actorFirebaseId (D10 override stamps
    // and the users-for-agent self-check depend on it).
    request.user = {
      firebaseId: authenticatedFirebaseId,
      role: 'user',
      businessNumber: businessNumberHeader,
      actorFirebaseId: authenticatedFirebaseId,
      delegationScopes: [],
    };

    //TODO: If this agent need to update the business number to client, not of agent.
    // ✅ Extract `x-client-user-id` from headers (if exists)
    const clientUserId = Array.isArray(request.headers['x-client-user-id'])
      ? request.headers['x-client-user-id'][0]
      : request.headers['x-client-user-id'];

    const requiredScope = this.reflector.get<DelegationScope | undefined>(
      REQUIRED_DELEGATION_SCOPE_KEY,
      context.getHandler(),
    );

    const enforceBeta = async () => {
      const handler = context.getHandler();
      const approval = requiredScope === DelegationScope.EXPENSES_APPROVE;
      if (!approval && !this.reflector.get<boolean>(HOME_EXPENSE_CAPABILITY, handler)) return;
      if (!await homePreparationOnly(this.userRepository, request, handler.name)) return;
      request.homePreparationOnly = true;
      if (approval && !this.reflector.get<boolean>(ALLOW_REPRESENTED_CLIENT_SUBMISSION_KEY, handler)) {
        throw new ForbiddenException('האישור החשבונאי אינו זמין במצב הניהול של העסק');
      }
    };

    if (!clientUserId) {
      await enforceBeta();
      // EXPENSES_APPROVE is an accounting-decision capability. Once an
      // ACTIVE accountant represents the owner, a self-request must not be
      // able to approve/edit/delete expenses merely because it carries the
      // owner's valid Firebase token. The sole exception is add-expense,
      // which is a submission only and is forced to PENDING by the service.
      if (requiredScope === DelegationScope.EXPENSES_APPROVE) {
        const allowedSelfServiceOperation = this.reflector.get<boolean | undefined>(
          ALLOW_REPRESENTED_CLIENT_SUBMISSION_KEY,
          context.getHandler(),
        ) ?? false;
        if (!allowedSelfServiceOperation && await this.hasActiveAccountantDelegation(authenticatedFirebaseId)) {
          this.logSecurityEvent(
            'authorization_represented_client_approval_denied',
            request,
            { requiredScope },
          );
          throw new ForbiddenException('הפעולה דורשת אישור של רואה החשבון המייצג');
        }
      }
      return true;
    }

    // ✅ Admin bypass — admins can act on behalf of any user (e.g., entering a
    // demo user from the admin panel) without needing an explicit delegation row.
    const authUser = await this.userRepository.findOne({ where: { firebaseId: authenticatedFirebaseId } });
    if (authUser?.role?.includes(UserRole.ADMIN)) {
      request.user.firebaseId = clientUserId;
      request.user.role = 'agent'; // same downstream semantics as an agent acting on behalf of a client
      // This is the only place the admin billing override is derived. It is
      // based on the verified actor's persisted ADMIN role, never on a header
      // or any other client-controlled bypass flag.
      request.isAdminImpersonation = true;
      await enforceBeta();
      return true;
    }

    // ✅ Otherwise, check if the authenticated agent has an ACTIVE delegation for this client
    const hasPermission = await this.delegationRepository.findOne({
      where: {
        userId: clientUserId,
        agentId: authenticatedFirebaseId,
        status: DelegationStatus.ACTIVE,
      },
    });

    if (!hasPermission) {
      this.logSecurityEvent('authorization_delegation_denied', request, {
        requiredScope: requiredScope ?? null,
      });
      throw new ForbiddenException(
        'You do not have permission to access this user’s data',
      );
    }

    const scopes = hasPermission.scopes ?? [];

    // Per-route override (e.g. EXPENSES_APPROVE on the review-approve
    // endpoints, or DOCUMENTS_READ on a POST that's semantically a read —
    // see RequiredDelegationScope) wins over the generic per-verb default.
    // Default: GET → DOCUMENTS_READ, POST/PUT/PATCH/DELETE → DOCUMENTS_WRITE.
    const isWriteMethod = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method);
    const effectiveScope = requiredScope
      ?? (isWriteMethod ? DelegationScope.DOCUMENTS_WRITE : DelegationScope.DOCUMENTS_READ);

    // DOCUMENTS_READ has never been individually enforced — any ACTIVE
    // delegation implies read access (including legacy NULL-scopes rows),
    // matching the historical GET behavior. Only DOCUMENTS_WRITE and
    // EXPENSES_APPROVE actually gate on scope presence.
    if (effectiveScope !== DelegationScope.DOCUMENTS_READ && !scopes.includes(effectiveScope)) {
      this.logSecurityEvent('authorization_delegation_scope_denied', request, {
        requiredScope: effectiveScope,
      });
      throw new ForbiddenException(this.scopeErrorMessage(effectiveScope));
    }

    // ✅ Modify `request.user` to represent the client
    request.user.firebaseId = clientUserId; // ✅ Switch Firebase ID to client
    request.user.role = 'agent'; // ✅ Mark that the request is on behalf of a client
    request.user.delegationScopes = scopes;
    // Real delegation-based impersonation only — distinct from the admin
    // impersonation flag above. Both authorize a billing override, while the
    // distinction remains visible to downstream policy and the frontend.
    request.isDelegatedAccess = true;

    return true;
  }

  private async hasActiveAccountantDelegation(clientFirebaseId: string): Promise<boolean> {
    const delegations = await this.delegationRepository.find({
      where: { userId: clientFirebaseId, status: DelegationStatus.ACTIVE },
    });
    for (const delegation of delegations) {
      const agent = await this.userRepository.findOne({
        where: { firebaseId: delegation.agentId },
      });
      if (agent?.role?.includes(UserRole.ACCOUNTANT)) return true;
    }
    return false;
  }

  private async validateToken(
    token: string,
    request: AuthenticatedRequest,
  ): Promise<admin.auth.DecodedIdToken> {
    try {
      return await admin.auth().verifyIdToken(token, true);
    } catch (error) {
      this.logSecurityEvent('auth_invalid_firebase_token', request);
      throw new UnauthorizedException('Invalid authorization token');
    }
  }

  /**
   * Emits only bounded operational metadata. Never add token values, Firebase
   * IDs, business numbers, headers, query strings or request bodies here.
   */
  private logSecurityEvent(
    securityEvent: string,
    request: AuthenticatedRequest,
    details: Record<string, string | null> = {},
  ): void {
    const rawPath = (request as any).path ?? (request as any).url ?? '';
    const path = String(rawPath).split(/[?#]/, 1)[0];
    this.logger.warn(
      JSON.stringify({
        event: 'security_event',
        securityEvent,
        severity: 'WARNING',
        method: request.method,
        path,
        ...details,
      }),
    );
  }

  private isMfaEnforcementEnabled(): boolean {
    return String(process.env.AUTH_MFA_REQUIRED).trim().toLowerCase() === 'true';
  }

  private scopeErrorMessage(scope: DelegationScope): string {
    switch (scope) {
      case DelegationScope.EXPENSES_APPROVE:
        return 'לרואה חשבון אין הרשאה לאישור הוצאות';
      case DelegationScope.DOCUMENTS_WRITE:
      default:
        return 'לרואה חשבון הרשאה לצפייה בלבד';
    }
  }
}
