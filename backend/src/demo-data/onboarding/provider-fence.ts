import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { ONBOARDING_IDENTITIES } from './registration.fixture';

/** Egress fence only: never grants simulation/auth rights. Does not change real-provider contracts. */
@Injectable()
export class OnboardingDemoProviderFence implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest();
    const uid = request.user?.firebaseId;
    const syntheticUid = Object.keys(ONBOARDING_IDENTITIES).some(
      (key) => uid === `onboarding-demo-${key}-v1`,
    );
    const route = request.route?.path || request.path || '';
    const normalizedRoute = route.replace(/\/$/, '');
    const providerAction =
      normalizedRoute.startsWith('/feezback/') ||
      (normalizedRoute.startsWith('/integrations/') &&
        ![
          '/integrations/google/status',
          '/integrations/outlook/status',
        ].includes(normalizedRoute));
    if (syntheticUid && providerAction)
      throw new ForbiddenException({
        code: 'USE_SYNTHETIC_ONBOARDING_CONNECTION',
        message:
          'This fixture must use the protected synthetic connection adapter.',
      });
    return next.handle();
  }
}
