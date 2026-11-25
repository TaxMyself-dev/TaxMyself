import { bankOptionsList } from '../pages/doc-create/doc-cerate.enum';
import { AbstractControl, ValidationErrors } from '@angular/forms';

export interface TransferDetails {
  bank: string;
  branch: string;
  accountNumber: string;
  beneficiary: string;
}

export const transferFields = [
  { key: 'bank', label: 'בנק', limit: 100 },
  { key: 'branch', label: 'סניף', limit: 20 },
  { key: 'accountNumber', label: 'מספר חשבון', limit: 40 },
  { key: 'beneficiary', label: 'שם המוטב', limit: 100 },
] as const;

export function allOrNoTransferDetails(control: AbstractControl): ValidationErrors | null {
  const values = transferFields.map(({key}) => String(control.value?.[key] ?? '').trim());
  const filled = values.filter(Boolean).length;
  return filled === 0 || filled === values.length ? null : { incompleteTransferDetails: true };
}

export function trimmedTransferDetails(value: any): TransferDetails | null {
  const result = Object.fromEntries(transferFields.map(({key}) => [key, String(value?.[key] ?? '').trim()])) as unknown as TransferDetails;
  return transferFields.some(({key}) => result[key]) ? result : null;
}

/** Ignore formatting in identifiers, but preserve meaningful hyphens/spaces in names. */
export function sameTransferField(key: keyof TransferDetails, a: string, b: string): boolean {
  const normalize = (value: string) => key === 'branch' || key === 'accountNumber'
    ? value.replace(/[\s-]/g, '') : value.trim().replace(/\s+/g, ' ');
  return normalize(a ?? '') === normalize(b ?? '');
}

export function sameTransferDetails(a: TransferDetails | null | undefined, b: TransferDetails | null | undefined): boolean {
  if (!a || !b) return !a && !b;
  return transferFields.every(({key}) => sameTransferField(key, a[key], b[key]));
}

/** Store the human-readable bank name, as expected by existing document PDFs.
 * Retain a legacy saved value until the operator explicitly selects another bank. */
export function transferBankOptions(current?: string | null): {name:string;value:string}[] {
  const options = bankOptionsList.map(bank => ({name:`${bank.name} (${bank.value})`,value:String(bank.name)}));
  if (current && !options.some(option => option.value === current)) {
    const bank = bankOptionsList.find(bank => bank.value === current);
    options.unshift({name:bank ? `${bank.name} (${bank.value})` : `${current} (ערך שמור)`,value:current});
  }
  return options;
}
