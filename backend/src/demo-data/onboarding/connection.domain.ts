import { allowedDemoDatabase, onboardingDemoKey } from './access';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  ONBOARDING_IDENTITIES,
  OnboardingDemoKey,
} from './registration.fixture';

export type DemoProvider = 'bank' | 'gmail' | 'outlook';
export type DemoOrigin = 'onboarding' | 'settings';
export type DemoOutcome = 'success' | 'cancel' | 'failure' | 'pending';
export interface DemoAttempt {
  provider: DemoProvider;
  origin: DemoOrigin;
  generation: number;
  authorization: 'started' | 'canceled' | 'failed' | 'pending' | 'verified';
  availability: 'none' | 'available';
  imported: 'not_started' | 'running' | 'completed' | 'empty' | 'failed';
  selection: string[];
  mailboxKey?: string;
  from?: string;
  to?: string;
  documents?: number[];
  progress?: { completed: number; total: number; matched: number; review: number };
}
/** Requires the caller to supply DB-verified identity, never an HTTP body. */
export function assertDemoIdentity(
  environment: { database: string; actualDatabase: string },
  actor: {
    uid: string;
    actorUid: string;
    delegated?: boolean;
    impersonated?: boolean;
  },
  persisted: {
    uid: string;
    email: string;
    identityNumber: string;
    role: string[];
    key: string;
  },
) {
  const key = persisted?.key as OnboardingDemoKey;
  const identity = ONBOARDING_IDENTITIES[key];
  if (
    !allowedDemoDatabase(environment.database, environment.actualDatabase) ||
    onboardingDemoKey(actor?.uid) !== key ||
    !identity ||
    !actor?.uid ||
    actor.uid !== actor.actorUid ||
    actor.delegated ||
    actor.impersonated ||
    actor.uid !== persisted.uid ||
    identity.email !== persisted.email ||
    identity.id !== persisted.identityNumber ||
    persisted.role?.length !== 1 ||
    persisted.role[0] !== 'REGULAR'
  )
    throw new ForbiddenException('SYNTHETIC_DEMO_NOT_ALLOWED');
}
export function validateStart(provider: unknown, origin: unknown) {
  if (
    !['bank', 'gmail', 'outlook'].includes(provider as string) ||
    !['onboarding', 'settings'].includes(origin as string)
  )
    throw new BadRequestException('INVALID_DEMO_START');
}
export function validateOutcome(value: unknown, provider: DemoProvider) {
  if (
    ![
      'success',
      'cancel',
      'failure',
      ...(provider === 'bank' ? ['pending'] : []),
    ].includes(value as string)
  )
    throw new BadRequestException('INVALID_DEMO_OUTCOME');
}
export function validateRange(from: string, to: string) {
  const valid = (s: string) =>
    typeof s === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    Number.isFinite(Date.parse(`${s}T00:00:00Z`)) &&
    new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;
  if (
    !valid(from) ||
    !valid(to) ||
    from > to ||
    to > new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' })
  )
    throw new BadRequestException('INVALID_DEMO_RANGE');
}
export function assertGeneration(actual: number, expected: number) {
  if (actual !== expected) throw new ForbiddenException('STALE_DEMO_EVENT');
}

/** CLI enrollment is limited to the exact two declared Firebase identities. */
export function assertDemoManifestIdentity(
  key: string,
  uid: string,
  email: string,
) {
  if (
    !Object.prototype.hasOwnProperty.call(ONBOARDING_IDENTITIES, key) ||
    uid !== `onboarding-demo-${key}-v1` ||
    email !== ONBOARDING_IDENTITIES[key as OnboardingDemoKey].email
  )
    throw new ForbiddenException('INVALID_ONBOARDING_DEMO_MANIFEST');
}
