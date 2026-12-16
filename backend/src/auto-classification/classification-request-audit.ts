import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { NextFunction, Request, Response } from 'express';
import { emitClassification } from './classification-telemetry';

const onboardingPath = '/api/agent-automation/onboarding/';

export function classificationRequestAudit(req: Request, res: Response, next: NextFunction) {
  const start = req.method === 'POST' && req.path === onboardingPath + 'start';
  const refresh = req.method === 'GET' && req.path === onboardingPath + 'result';
  if (!start && !refresh) return next();

  const requestId = randomUUID();
  res.locals.classificationRequestId = requestId;
  const startedAt = performance.now();
  const operation = start ? 'start' : 'result';
  if (start) emitClassification({ event: 'request_received', operation, requestId });

  res.once('finish', () => {
    if (start || res.statusCode >= 400) {
      emitClassification({
        event: 'request_finished', operation, requestId, status: res.statusCode,
        elapsedMs: Math.round(performance.now() - startedAt),
      });
    }
  });
  res.once('close', () => {
    if (!res.writableFinished) {
      emitClassification({
        event: 'request_closed', operation, requestId,
        elapsedMs: Math.round(performance.now() - startedAt),
      });
    }
  });
  next();
}
