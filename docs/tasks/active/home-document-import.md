# Onboarding document pull on home

Base: 63494252dc0722c24e1e89215b5443bb35de51a5.

- Completion opens the new home for users eligible for its existing beta rollout.
- The blue card tracks the existing onboarding Gmail run and refreshes the selected business and period without clearing table state.
- The latest email document from that run remains visible for review. The existing secure file preview opens the source file. When a document is linked, the overview updates the card, transaction row and calculation together.
- The overview adds the extraction creation timestamp. No schema, accounting calculation or matching rule changes.

Verification scope: Angular HomeBetaComponent, SetupComponent and SetupCollectionService specs, including 320, 390, 820 and 1440 pixel card geometry. Backend home-beta specs cover the overview model. Production builds cover frontend and backend compilation.

All focused checks passed on the final executable sources. Chrome Headless ran 86 tests and Jest ran 17. The backend build and Angular production build both exited 0. Angular emitted budget and CommonJS warnings. Browser tests used fixtures.
