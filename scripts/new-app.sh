#!/usr/bin/env bash
# Creates a React Native app with the packed library, the way the README says and with the latest versions.
# Usage: scripts/new-app.sh <directory to create>
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
app=${1:?Usage: scripts/new-app.sh <directory to create>}

# The first block of a language after a line of the README.
block() {
  awk -v from="$1" -v lang="$2" '
    index($0, from) == 1 { found = 1 }
    found && index($0, "```" lang) == 1 { inside = 1; next }
    inside && /^```/ { exit }
    inside
  ' "$root/README.md"
}

cd "$root"
yarn prepare
tarball=$root/$(npm pack --ignore-scripts --silent)
trap 'rm -f "$tarball"' EXIT

npx --yes @react-native-community/cli@latest init FlumeNewApp --directory "$app" \
  --skip-git-init --install-pods false --pm npm
cd "$app"
npm install "$tarball" react-native-worklets@latest

block '## Installation' js > babel.config.js
block '## Usage' tsx > App.tsx
grep -q 'react-native-worklets/plugin' babel.config.js
grep -q 'react-native-flume' App.tsx
npx tsc --noEmit

node -p "['react-native', 'react-native-worklets', 'react-native-flume'].map((name) => name + ' ' + require(name + '/package.json').version).join('\n')"
