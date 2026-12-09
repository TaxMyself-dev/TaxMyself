# Safe Cloud Tasks cancellation

The bounded enqueue caller can abort while Google OAuth metadata/token acquisition is still pending. The earlier check after getClient did not cover that interval. With a JSON body, node-fetch can turn an already-aborted request into an unhandled internal Readable error and terminate Node, even when the request promise rejects.

For caller-cancellable requests, GoogleHttpTaskTransport now checks the signal again in the authenticated Gaxios adapter. It owns an explicit JSON Readable with a request-local error handler; body errors reject the operation, and the stream is destroyed on completion. This also covers cancellation during lazy fetch setup and in-flight HTTP. No global exception handler is installed and no error is converted to success. Existing timeout values, retry:false, task names, OIDC identities, durable repair and AI admission remain intact.

Non-cancellable callers, including billing, retain their existing object body, timeout and retry defaults. Shared transport consumers are document AI, document-email tasks and billing tasks; their focused tests are included. The wire payload remains exactly {task} with application/json.

Focused verification before the final build: six child-process tests using the real Google OAuth/Gaxios/node-fetch stack with fake authorization and loopback-only HTTP passed on local Node24; four Jest suites passed83tests. Cases cover cancellation before client acquisition, after OAuth metadata, during lazy fetch setup, in-flight abort, successful exact payload and one409 response without an extra send. A unit case also verifies owned-stream errors propagate.

Commands from backend:

~~~sh
node --test scripts/google-task-cancellation.test.cjs
node node_modules/jest/bin/jest.js --runInBand --runTestsByPath src/cloud-tasks/google-task-transport.spec.ts src/document-ai/document-ai-tasks.spec.ts src/documents/document-email-tasks.spec.ts src/billing/services/billing-tasks.service.spec.ts
~~~

The regression script accepts QA_TASK_TRANSPORT_MODULE to test the actual compiled module inside a Linux Node22 final image; otherwise it transpiles only this source module for the local diagnostic. Every case runs in a separate process so an unhandled stream event fails the test. No external HTTP, credentials, database or paid AI is used.

Final compilation/image checks and the39-message rerun are tracked in the subsequent verification report. The existing USD1 approval is cumulative: prior conservative spend/reservations67552microUSD remain charged to the ledger, leaving932448microUSD. Unknown paid requests from the interrupted run are not replayed.
