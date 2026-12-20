import { DEV_ANALYTICS_MEASUREMENT_ID } from './dev-analytics-measurement-id';
import { environment as base } from './environment.local-base';

export const environment = {
  ...base,
  analyticsMeasurementId: DEV_ANALYTICS_MEASUREMENT_ID,
};
