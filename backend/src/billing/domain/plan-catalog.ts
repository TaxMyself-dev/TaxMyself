import { SubscriptionPlan } from '../entities/subscription-plan.entity';
import { BillingCatalog } from '../entities/subscription.entity';

type CatalogPlan = Pick<SubscriptionPlan, 'slug' | 'isPublic'>;

/** Plan visibility is based on the assigned catalog, never banking connection state. */
export function isPlanInCatalog(catalog: BillingCatalog | undefined, target: CatalogPlan): boolean {
  return catalog === 'REFERRAL'
    ? target.isPublic === false && target.slug.startsWith('referral-')
    : target.isPublic !== false;
}
