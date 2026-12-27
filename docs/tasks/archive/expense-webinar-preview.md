# Expense calculator and webinar preview

W3, eharel-branch-2, base 163eb7a1b. Local review only.

Use the shared calculator on the public page and private deck. Verify automatic income bands, manual rates, annual conversion, minimum insurance, cover and offer contact. Keep webinar content out of public files. No deployment.
WORKER_COMPLETE — awaiting local user review. Shared calculator tests, strict standalone TypeScript check, landing and webinar builds, and webinar-boundary checks passed. Browser checked income/manual, monthly/yearly, minimum, slide 13 at 1280x720 and mobile width, slide 1 and slide 17 WhatsApp target. No message sent or authenticated admin/live interaction. Assumes constant status, nonnegative profit and no personal credits.

## Manager verification — b36e6d206

Elazar authorized main delivery of the website and webinar only, superseding local-only status. No deployment. W3 commits 443f57aa9, eacd16b70, b9dee9926 and 44abece3c combined with origin/main 753f256f3. Compared raw file changes to the worker range, identical across 13 files. Excluded W5 records. Before integration checked main start/serve, environment, process overrides, PORT and API: 4200 / 3000 / http://localhost:3000/. No port overrides committed.

Strict tsc for expense-income, shared calculator assertions, Astro public build (6 pages), webinar build and boundary checks (4 public calculators, private 18-slide deck) passed. Rebuilt HTML byte-identical to committed asset. W3 retained for preview on 45687.
Return check: 44abece3c delivered as ancestor of origin/main f0ac66d35. Landing and webinar asset unchanged. Local preview 45687 no longer listening, no writer, edits, pending operation or locks. Only ignored dependencies and outputs remain. Live-site review does not use the local preview.
CLOSED 2026-12-27. W3 returned at f0ac66d35 and reassigned to KT-129.
