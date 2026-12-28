#!/usr/bin/env bash
# Runs the tests of native rows with another React than the one of the repository, such as latest or canary. They draw the same
# components on React's own reconciler and on ours, which answers hooks through what React keeps to itself.
set -euo pipefail
cd "$(dirname "$0")/.."

TAG=${1:?a version or a tag of react, such as canary}
DIR=$(mktemp -d)
trap 'rm -rf "$DIR"' EXIT

cp -R src tsconfig.json vitest.config.ts "$DIR"
VITEST=$(node -p "require('./package.json').devDependencies.vitest")
cd "$DIR"
echo '{ "private": true, "type": "module" }' > package.json
npm install --no-audit --no-fund --loglevel=error \
  "react@$TAG" "react-reconciler@$TAG" "react-test-renderer@$TAG" "vitest@$VITEST" react-refresh
node -p "'React ' + require('react/package.json').version"
npx vitest run src/__tests__/reconciler src/__tests__/rows
