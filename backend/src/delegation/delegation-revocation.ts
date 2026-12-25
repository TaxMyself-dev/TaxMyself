import type { DriveAccessRevocationResult } from '../users/users.service';
import { DelegationStatus } from './delegation.entity';

export type DriveRevocationStatus = 'NOT_CHECKED' | 'PENDING' | 'COMPLETE' | 'RETAINED';

export interface DriveRevocationSummary {
  driveStatus: DriveRevocationStatus;
  retainedAccess: boolean;
  message: string;
}

export interface DelegationRevocationResponse extends DriveRevocationSummary {
  id: number;
  status: DelegationStatus.REVOKED;
}

export interface OwnerPermission extends DriveRevocationSummary {
  id: number;
  agentId: string;
  email: string;
  fullName: string;
  scopes: string[];
  status: DelegationStatus;
}

export function summarizeDriveRevocation(result?: DriveAccessRevocationResult): DriveRevocationSummary {
  const retainedAccess = !!result?.retainedFolderIds.length;
  if (!result || result.pendingFolderIds.length > 0) {
    return {
      driveStatus: 'PENDING', retainedAccess,
      message: 'ההרשאה במערכת בוטלה; ביטול הגישה למסמכים ב־Drive טרם הושלם או לא ניתן לאמת אותו. יש לנסות שוב.' +
        (retainedAccess ? ' בחלק מהתיקיות נשמרת גישה מכוח הרשאה תקפה אחרת.' : ''),
    };
  }
  if (retainedAccess) {
    return { driveStatus: 'RETAINED', retainedAccess,
      message: 'ההרשאה במערכת בוטלה. בחלק מתיקיות Drive נשמרת גישה מכוח הרשאה תקפה אחרת.' };
  }
  return { driveStatus: 'COMPLETE', retainedAccess,
    message: 'ההרשאה במערכת בוטלה ובדיקת שיתופי Drive שבניהול המערכת הושלמה.' };
}
