import { SetMetadata } from '@nestjs/common';
import { Repository } from 'typeorm';
import { User } from '../users/user.entity';
import { UserRole } from '../enum';
import { isDemoEmail } from '../demo-data/profiles';
import { AuthenticatedRequest } from '../interfaces/authenticated-request.interface';

// Include the capability in existing review screens without changing their read permissions.
export const HOME_EXPENSE_CAPABILITY = 'homeExpenseCapability';
export const HomeExpenseCapability = () => SetMetadata(HOME_EXPENSE_CAPABILITY, true);

// Applied after verified Firebase identity only. Never trust a business header to
// authorize an operation whose actual business comes from a path ID or a batch.
export async function homePreparationOnly(
  users: Repository<User>,
  req: AuthenticatedRequest,
  action: string,
) {
  const uid = req.user.firebaseId;
  const owner = await users.findOne({ where: { firebaseId: uid }, select: ['email', 'role'] });
  if (
    !owner ||
    !(isDemoEmail(owner.email) || (!req.isAdminImpersonation && owner.role?.includes(UserRole.ADMIN)))
  )
    return false;
  const locked = await users.query(
    "SELECT b.businessNumber FROM home_beta_management m JOIN business b ON b.id=m.business_id AND b.firebaseId=m.owner_uid WHERE m.owner_uid=? AND m.management<>'self'",
    [uid],
  );
  if (!locked.length) return false;
  const restricted = (value: unknown) =>
    typeof value !== 'string' || !value.trim() || locked.some((row) => row.businessNumber === value.trim());
  if (action === 'getExpensesToBuildReport') return restricted(req.query?.businessNumber);
  if (action === 'getReportPreview') return restricted(req.body?.businessNumber);
  if (action === 'addExpense') return restricted(req.user.businessNumber);
  if (['approveMatched', 'approveDocCash', 'approveTxNoDoc', 'bulkConfirmFromDrive'].includes(action))
    return restricted(req.body?.businessNumber?.trim() || req.user.businessNumber);
  if (
    [
      'approvePendingExpense',
      'reclassifyExpense',
      'overrideExpenseMapping',
      'completeExpenseMapping',
      'updateExpense',
    ].includes(action)
  ) {
    const [expense] = await users.query('SELECT businessNumber FROM expense WHERE userId=? AND id=?', [
      uid,
      Number(req.params?.id),
    ]);
    return restricted(expense?.businessNumber);
  }
  // Legacy batch/rule actions may span multiple businesses.
  return true;
}
