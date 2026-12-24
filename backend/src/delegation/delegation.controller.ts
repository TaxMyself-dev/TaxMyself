import {
  Controller,
  Post,
  Get,
  Delete,
  Patch,
  Body,
  Headers,
  UseGuards,
  Query,
  Param,
  ParseIntPipe,
  Req,
  HttpCode,
  HttpStatus,
  ForbiddenException,
  GoneException,
} from '@nestjs/common';
import { DelegationService } from './delegation.service';
import { UsersService } from 'src/users/users.service';
import { FirebaseAuthGuard } from 'src/guards/firebase-auth.guard';
import { AuthenticatedRequest } from 'src/interfaces/authenticated-request.interface';
import { CreateClientByAccountantDto } from './dtos/create-client-by-accountant.dto';

@Controller('delegations')
export class DelegationController {
  constructor(
    private readonly delegationService: DelegationService,
    private readonly usersService: UsersService,
  ) {}


  @Post('invite')
  async sendInvitation(
    @Body('email') email: string, 
    @Headers('token') token: string): Promise<any> {
      console.log("delegation invite - start");
      const userId = await this.usersService.getFirbsaeIdByToken(token);
      return this.delegationService.handleInvitation(email, userId);
  }


  @Get('approve-delegation')
  async ApproveDelegation(@Query('token') token: string): Promise<any> {

    const result = await this.delegationService.grantPermission(token);

    if (result.success) {
      return {
        message: result.message, // Provide a success message only
      };
    } else {
      throw new Error('Delegation failed'); // This would rarely trigger as exceptions are thrown for errors
    }

  }


  @Get('users-for-agent/:agentId')
  @UseGuards(FirebaseAuthGuard)
  async getUsersForAgent(
    @Req() request: AuthenticatedRequest,
    @Param('agentId') agentId: string,
  ): Promise<any> {
    // Self-or-admin: compare against the caller's OWN identity
    // (actorFirebaseId survives the impersonation swap — the frontend sends
    // x-client-user-id on every request while impersonating, and the clients
    // panel must keep loading the accountant's list during impersonation).
    const actorFirebaseId = request.user?.actorFirebaseId;
    if (!actorFirebaseId) throw new ForbiddenException('לא אותחל משתמש');
    const [isAdmin, isAccountant] = await Promise.all([
      this.usersService.isAdmin(actorFirebaseId),
      this.usersService.isAccountant(actorFirebaseId),
    ]);
    if (!isAdmin && (!isAccountant || actorFirebaseId !== agentId)) {
      throw new ForbiddenException('אין הרשאה לצפות ברשימת לקוחות של מייצג אחר');
    }
    const users = await this.delegationService.getUsersForAgent(agentId);
    return users;
  }

  /**
   * Get list of users who have permission on my data (ההרשאות שלי).
   */
  @Get('my-permissions')
  @UseGuards(FirebaseAuthGuard)
  async getMyPermissions(@Req() request: AuthenticatedRequest): Promise<any> {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new ForbiddenException('לא אותחל משתמש');
    return this.delegationService.getDelegationsForOwner(firebaseId);
  }

  /**
   * Grant view-only permission to a user by email. Sends email to that user.
   */
  @Post('grant-view')
  @UseGuards(FirebaseAuthGuard)
  @HttpCode(HttpStatus.CREATED)
  async grantViewByEmail(
    @Req() request: AuthenticatedRequest,
    @Body('email') email: string,
  ): Promise<{ message: string }> {
    if (request.user?.role === 'agent' || request.user?.actorFirebaseId !== request.user?.firebaseId) {
      throw new ForbiddenException('רק בעל החשבון יכול להעניק הרשאה');
    }
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new ForbiddenException('לא אותחל משתמש');
    if (!email || typeof email !== 'string' || !email.trim()) {
      throw new ForbiddenException('נא להזין כתובת אימייל');
    }
    return this.delegationService.grantViewPermissionByEmail(firebaseId, email);
  }

  /**
   * Revoke a delegation the current user (client) previously granted.
   * Client-only: the caller must be the delegation's own owner, authenticated
   * normally — never callable while impersonating (role === 'agent' covers
   * both accountant-delegation impersonation and the admin-bypass path, see
   * FirebaseAuthGuard), so an accountant can never revoke their own access.
   */
  @Patch(':id/revoke')
  @UseGuards(FirebaseAuthGuard)
  async revokeDelegation(
    @Req() request: AuthenticatedRequest,
    @Param('id', ParseIntPipe) id: number,
  ): Promise<{ message: string }> {
    if (request.user?.role === 'agent') {
      throw new ForbiddenException('לרואה חשבון אין הרשאה לבטל הרשאות');
    }
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new ForbiddenException('לא אותחל משתמש');
    await this.delegationService.revokeDelegation(firebaseId, id);
    return { message: 'ההרשאה בוטלה בהצלחה' };
  }

  /**
   * Returns the accountant's referral signup link, generating the underlying
   * code lazily on first call. Accountant-only.
   */
  @Get('my-referral-code')
  @UseGuards(FirebaseAuthGuard)
  async getMyReferralCode(
    @Req() request: AuthenticatedRequest,
  ): Promise<{ code: string; link: string }> {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new ForbiddenException('לא אותחל משתמש');
    const isAccountant = await this.usersService.isAccountant(firebaseId);
    if (!isAccountant) throw new ForbiddenException('גישה מותרת רק לרואה חשבון');

    const code = await this.delegationService.getOrCreateReferralCode(firebaseId);
    const frontendUrl = process.env.FRONTEND_URL ?? 'https://app.keepintax.co.il';
    return { code, link: `${frontendUrl}/register?ref=${code}` };
  }

  /**
   * Existing-user consent for a referral link (POST /delegations/referral-consent).
   * Reached only from the authenticated /referral-consent/:code page — an
   * already-registered user grants the referring accountant full access.
   * Delegation-only; does not touch Subscription/plan/trial.
   */
  @Post('referral-consent')
  @UseGuards(FirebaseAuthGuard)
  @HttpCode(HttpStatus.CREATED)
  async referralConsent(
    @Req() request: AuthenticatedRequest,
    @Body('code') code: string,
  ): Promise<{ message: string; accountantName: string }> {
    if (request.user?.role === 'agent' || request.user?.actorFirebaseId !== request.user?.firebaseId) {
      throw new ForbiddenException('רק בעל החשבון יכול להעניק הרשאה');
    }
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new ForbiddenException('לא אותחל משתמש');
    if (!code || typeof code !== 'string' || !code.trim()) {
      throw new ForbiddenException('קוד הפניה חסר');
    }
    return this.delegationService.consentToReferral(firebaseId, code.trim());
  }

  /**
   * Temporarily retired for launch: clients complete their own registration.
   * Keep a clear response for older frontends; never invoke account provisioning.
   */
  @Post('create-client')
  @UseGuards(FirebaseAuthGuard)
  @HttpCode(HttpStatus.CREATED)
  async createClient(
    @Req() request: AuthenticatedRequest,
    @Body() dto: CreateClientByAccountantDto,
  ): Promise<{ firebaseId: string; fullName: string }> {
    throw new GoneException('יצירת לקוח בידי רואה החשבון הושבתה זמנית. יש לשלוח ללקוח את קישור ההרשמה האישי כדי שישלים את ההרשמה בעצמו.');
  }

  /**
   * Remove a client from the accountant's list (delete delegation only).
   * Only the accountant who owns the delegation can delete it.
   */
  @Delete('client/:clientId')
  @UseGuards(FirebaseAuthGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  async deleteClient(
    @Req() request: AuthenticatedRequest,
    @Param('clientId') clientId: string,
  ): Promise<void> {
    const firebaseId = request.user?.firebaseId;
    if (!firebaseId) throw new ForbiddenException('לא אותחל משתמש');
    const isAccountant = await this.usersService.isAccountant(firebaseId);
    if (!isAccountant) throw new ForbiddenException('גישה מותרת רק לרואה חשבון');
    await this.delegationService.deleteClientByAccountant(firebaseId, clientId);
  }

  /**
   * Grant permission to a delegate
   * POST /delegations
   */
  // @Post()
  // async grantPermission(
  //   @Body('ownerId') ownerId: string, // User granting access
  //   @Body('delegateId') delegateId: string, // User receiving access
  // ) {
  //   return this.delegationService.grantPermission(ownerId, delegateId);
  // }

  /**
   * Revoke permission from a delegate
   * DELETE /delegations
   */
  // @Delete()
  // async revokePermission(
  //   @Body('ownerId') ownerId: string, // User revoking access
  //   @Body('delegateId') delegateId: string, // User losing access
  // ) {
  //   await this.delegationService.revokePermission(ownerId, delegateId);
  //   return { message: 'Permission revoked successfully' };
  // }

  /**
   * Get the list of users managed by a delegate
   * GET /delegations
   */
  // @Get()
  // async getManagedUsers(@Req() req) {
  //   const delegateId = req.user.id; // Get the authenticated user's ID from the request
  //   return this.delegationService.getUsersManagedBy(delegateId);
  // }
}
