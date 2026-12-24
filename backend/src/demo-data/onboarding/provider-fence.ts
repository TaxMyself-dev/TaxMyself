import {
  CallHandler,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { onboardingDemoKey } from './access';

/** Egress fence only: never grants simulation/auth rights. Does not change real-provider contracts. */
@Injectable()
export class OnboardingDemoProviderFence implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    const request = context.switchToHttp().getRequest();
    const uid = request.user?.firebaseId;
    if (!onboardingDemoKey(uid)) return next.handle();
    const route = request.route?.path || request.path || '';
    const normalizedRoute = route.replace(/\/$/, '');
    const writes = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    const providerAction =
      (writes && /^\/(billing|shaam|inbound-email|mail|delegations)\//.test(normalizedRoute)) ||
      /^\/documents\/(me\/(process-inbox|retry-processing|ocr-file|upload-to-inbox)|create-doc|generate-multiple|finalize-allocation)(\/|$)/.test(normalizedRoute) ||
      /^\/transactions\/(trigger-sync|retry-source|post-consent-sync)$/.test(normalizedRoute) ||
      normalizedRoute === '/users/me/drive-folder' ||
      normalizedRoute.startsWith('/feezback/') ||
      (normalizedRoute.startsWith('/integrations/') &&
        ![
          '/integrations/google/status',
          '/integrations/outlook/status',
        ].includes(normalizedRoute));
    if (providerAction)
      throw new ForbiddenException({
        code: 'USE_SYNTHETIC_ONBOARDING_CONNECTION',
        message:
          'This fixture must use the protected synthetic connection adapter.',
      });
    return next.handle();
  }
}
