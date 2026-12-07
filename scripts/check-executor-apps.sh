#!/usr/bin/env bash
# Type-check every Executor app against the `apps` version its package.json pins,
# then run the apps' unit tests (executor-apps/tests/, Node's test runner).
set -euo pipefail
cd "$(dirname "$0")/../executor-apps"
# renovate: datasource=npm depName=typescript
typescript=7.0.2
for dir in */; do
  app=${dir%/}
  [[ -f $app/package.json ]] || continue
  echo "== $app"
  (
    cd "$app"
    # node_modules is gitignored and never uploaded by `executor apps deploy`.
    npm install --no-package-lock --no-audit --no-fund --silent
    npx -y -p "typescript@$typescript" tsc --ignoreConfig --noEmit --strict --skipLibCheck \
      --module nodenext --moduleResolution nodenext --target es2022 index.ts
  )
done
node --import ./tests/resolve-ts.mjs --test --test-reporter=dot 'tests/**/*.test.ts'
