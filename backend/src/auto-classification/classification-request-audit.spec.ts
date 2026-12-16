import { EventEmitter } from 'node:events';
import { Request, Response } from 'express';
import { classificationRequestAudit } from './classification-request-audit';

function response(status: number) {
  return Object.assign(new EventEmitter(), {
    statusCode: status, locals: {}, writableFinished: false,
  }) as unknown as Response;
}

describe('classification request audit', () => {
  const basePath = '/api/agent-automation/onboarding/';

  it('records a rejected result read without recording its query string', () => {
    const info = jest.spyOn(console, 'info').mockImplementation(() => {});
    try {
      const res = response(503);
      const request = {
        method: 'GET', path: basePath + 'result', query: { businessNumber: 'private-value' },
      } as unknown as Request;
      const next = jest.fn();
      classificationRequestAudit(request, res, next);
      res.emit('finish');
      expect(next).toHaveBeenCalledTimes(1);
      expect(JSON.parse(info.mock.calls[0][0])).toMatchObject({
        event: 'request_finished', operation: 'result', status: 503,
        requestId: res.locals.classificationRequestId,
      });
      expect(info.mock.calls[0][0]).not.toContain('private-value');
    } finally {
      info.mockRestore();
    }
  });

  it('records an interrupted start with the same ID as its receipt', () => {
    const info = jest.spyOn(console, 'info').mockImplementation(() => {});
    try {
      const res = response(200);
      const request = { method: 'POST', path: basePath + 'start' } as Request;
      classificationRequestAudit(request, res, jest.fn());
      res.emit('close');
      expect(info.mock.calls.map(([line]) => JSON.parse(line))).toEqual([
        expect.objectContaining({ event: 'request_received', requestId: res.locals.classificationRequestId }),
        expect.objectContaining({ event: 'request_closed', requestId: res.locals.classificationRequestId }),
      ]);
    } finally {
      info.mockRestore();
    }
  });
});
