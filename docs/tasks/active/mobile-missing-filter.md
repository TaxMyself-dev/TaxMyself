# Mobile missing-document shortcut

Based on e904faaa. On mobile the yellow card selects the same missing-document filter as the menu, including rows outside the estimate. Scroll to the filter once Angular renders the transactions tab. Desktop retains the projected subset. No change to totals, accounting rules, schema, security, external contracts or deployment.

From frontend with Node 20.20.2 and Chrome Headless 158, using synthetic data and a local Karma port wrapper on 9943 (omit --karma-config for the normal port)

```sh
node_modules/.bin/ng test --watch=false --browsers=ChromeHeadless --progress=false --karma-config=/tmp/mhome/karma.cjs --ts-config=tsconfig.home-beta.spec.json --include=src/app/pages/my-account/home-beta.component.spec.ts --include=src/app/pages/my-account/my-account-profile-refresh.spec.ts
```

The first run passed 51 of 52. The scroll assertion ran before application rendering completed. Flushing the Angular application render in the test preserved the assertion and all 52 passed. The test observes the scroll target, without checking physical device positioning. No release build or live account test.
