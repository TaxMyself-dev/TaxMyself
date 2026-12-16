import 'dotenv/config';
import { isAllowedDevCompletionRequest, isDevCompletionOnly } from './billing/domain/dev-completion-mode';
import { pdfDiagnosticsMiddleware } from './documents/pdf/pdf-diagnostics';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { AppModule } from './app.module';
import * as bodyParser from 'body-parser';
import { HttpExceptionFilter } from './filters/http-exception.filter';
import { classificationRequestAudit } from './auto-classification/classification-request-audit';
import { startupTiming } from './startup-timing';

async function bootstrap() {
  if (process.env.BILLING_DEV_RECOVERY_PROBE_CONFIG && !isDevCompletionOnly()) {
    throw new Error('Recovery acceptance hooks require the isolated dev completion profile');
  }
  startupTiming.mark('bootstrap.entry', 'milestone');
  console.log('🔥 NestJS bootstrap started');
  const app = await startupTiming.measureAsync(
    'nest_factory.create.complete',
    () =>
      NestFactory.create(AppModule, {
        bodyParser: false,
        logger: ['warn', 'error', 'debug', 'verbose', 'fatal'],
      }),
  );
  if (process.env.BILLING_DEV_RECOVERY_PROBE_CONFIG) {
    // Local-only acceptance hook validates its own DB/project/profile scope.
    require(require('path').join(__dirname, '../scripts/qa/billing-recovery-faults.cjs'))
      .install(app, process.env.BILLING_DEV_RECOVERY_PROBE_CONFIG);
  }
  app.use(classificationRequestAudit);
  app.use((req: any, res: any, next: () => void) => {
    if (!isAllowedDevCompletionRequest(req.method, req.path)) {
      return res.status(503).json({ status: 'dev_completion_only', message: 'Only readiness and authenticated completion routes are enabled' });
    }
    next();
  });
  app.use(pdfDiagnosticsMiddleware);
  // TypeORM establishes its connection while Nest builds the application
  // graph. This is a readiness milestone, not an isolated DB duration.
  startupTiming.mark('database.ready_milestone', 'milestone');
  if (startupTiming.isEnabled()) {
    app.use(startupTiming.firstRequestMiddleware());
  }
  app.useGlobalFilters(new HttpExceptionFilter());
  // Runs modules' shutdown hooks on SIGTERM/SIGINT: the agent harness
  // disposes its runtime there (final telemetry flush, its MySQL pool).
  app.enableShutdownHooks();
  app.use(require('cors')('*'));
  // Preserve Lychee signature bytes and cap the event independently of uploads.
  app.use('/webhooks/lychee', bodyParser.json({ limit: '256kb', inflate: false,
    verify: (req: any, _res, buf) => { req.rawBody = buf; } }));

  // Mailgun posts route notifications as urlencoded data when there are no
  // attachments. Multipart notifications are parsed later by the controller's
  // Multer interceptor, because this middleware ignores other content types.
  app.use(
    '/webhooks/mailgun',
    bodyParser.urlencoded({ extended: false, limit: '1mb' }),
  );

  // Capture raw body for agent authentication (only for /agent routes)
  // This middleware runs only for agent routes to support HMAC signature verification
  app.use((req: any, _res: any, next: any) => {
    // Only process agent routes - skip for all other routes
    if (!req.path.startsWith('/agent')) {
      return next(); // Skip raw body capture for non-agent routes
    }

    // For GET requests, raw body is empty
    if (req.method === 'GET') {
      req.rawBody = '';
      return next();
    }

    // Read the stream and capture raw body for agent routes only
    const chunks: Buffer[] = [];

    req.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });

    req.on('end', () => {
      const bodyBuffer = Buffer.concat(chunks as any);
      // Store raw body as string for HMAC verification
      req.rawBody = bodyBuffer.toString('utf8');

      // Manually parse JSON if content-type is application/json
      const contentType = req.headers['content-type'] || '';
      if (contentType.includes('application/json')) {
        try {
          req.body = JSON.parse(req.rawBody);
        } catch (err) {
          return next(new Error('Invalid JSON in request body'));
        }
      } else {
        req.body = {};
      }

      next();
    });

    req.on('error', (err: Error) => {
      next(err);
    });
  });

  // Parse JSON for all non-agent routes + capture rawBody for Feezback routes
  app.use((req: any, res: any, next: any) => {
    // If body was already parsed by our /agent middleware, skip bodyParser
    if (req.body !== undefined) {
      return next();
    }

    // The agent harness (/api/agent, KT-089) reads its own request body as a
    // stream, with its own size limit (a chat message with attachments), so
    // it is left unparsed here.
    if (req.path?.startsWith('/api/agent/')) {
      return next();
    }

    return bodyParser.json({
      limit: '50mb',
      verify: (req2: any, _res, buf) => {
        // Capture raw body for Feezback (router/webhook) routes
        // Feel free to widen to all routes if you want.
        if (req2.path?.startsWith('/feezback')) {
          req2.rawBody = buf; // Buffer (best for exact forwarding / signature checks)
        }
      },
    })(req, res, next);
  });

  // // Only use bodyParser for non-JSON content types (or skip if we already parsed)
  // app.use((req: any, res: any, next: any) => {
  //   // If body was already parsed by our middleware, skip bodyParser
  //   if (req.body !== undefined) {
  //     return next();
  //   }
  //   // Otherwise use bodyParser
  //   bodyParser.json({ limit: '50mb' })(req, res, next);
  // });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  // // -----------------------------
  // // 🚀 Fetch SERVER external IP automatically on startup
  // // -----------------------------
  // const httpService = app.get(HttpService);

  // try {
  //   const { data } = await firstValueFrom(
  //     httpService.get('https://api.bigdatacloud.net/data/client-info')
  //   );

  //   console.log('===========================================');
  //   console.log('🚀 External IP detected:', data.ipString);
  //   console.log('===========================================');

  // } catch (err) {
  //   console.error('❌ Failed to fetch external IP:', err.message);
  // }

  await startupTiming.measureAsync('application.init.complete', () =>
    app.init(),
  );
  await startupTiming.measureAsync('listen.complete', () =>
    app.listen(parseInt(process.env.PORT) || 8080, '0.0.0.0'),
  );
  startupTiming.completeFromProcessStart('startup.total_ready');
  console.log(
    `✅ Server is listening on port ${parseInt(process.env.PORT) || 8080}`,
  );
}
bootstrap();
