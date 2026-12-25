import { Subject } from 'rxjs';

// Same-process hint only. The database scan recovers missed notifications.
const imports = new Subject<string>();
export const transactionImports = imports.asObservable();

export function notifyTransactionImport(owner: string): void {
  imports.next(owner);
}
