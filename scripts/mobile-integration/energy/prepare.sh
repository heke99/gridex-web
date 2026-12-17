#!/usr/bin/env bash
# Build outside the checkout with a separate application ID and no account services.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../../.." && pwd)
target=$(mktemp -d "${TMPDIR:-/tmp}/gridex-energy.XXXXXXXX")
app="$target/apps/mobile"
mkdir -p "$app/src" "$app/brands" "$target/packages/customer-backend"
cp -R "$root/packages/mobile-foundation" "$target/packages/"
cp -R "$root/apps/mobile/"{node_modules,package.json,package-lock.json,index.ts,metro.config.mjs,tsconfig.json} "$app/"
cp "$root/apps/mobile/src/"{EnergyEditor,EnergyAppShell}.tsx "$app/src/"
cp "$root/apps/mobile/brands/gridex.mjs" "$app/brands/"
cp "$here/App.tsx.in" "$app/App.tsx"
cp "$here/source.ts" "$app/"
cat > "$app/app.json" <<'JSON'
{"expo":{"name":"Gridex energiprov","slug":"gridex-energy-trial","version":"1.0.0","ios":{"bundleIdentifier":"se.gridex.energytrial"},"android":{"package":"se.gridex.energytrial"},"updates":{"enabled":false}}}
JSON
printf '%s\n' "$app"
