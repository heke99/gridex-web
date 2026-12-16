#!/usr/bin/env bash
# Isolated release build. Target an explicitly selected emulator, never a phone.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
if [[ $# != 2 ]]; then echo "Usage: bash run-device.sh android|ios simulator-id" >&2; exit 2; fi
platform=$1
device=$2
case "$platform" in
 android)
  [[ $device =~ ^emulator-[0-9]+$ ]] || exit 2
  command -v adb >/dev/null || { echo "Android SDK (adb) missing" >&2; exit 3; }
  [[ $(adb -s "$device" shell getprop ro.kernel.qemu | tr -d '\r') == 1 ]] || exit 3
  [[ $(adb -s "$device" shell getprop sys.boot_completed | tr -d '\r') == 1 ]] || exit 3
  export ANDROID_SERIAL="$device"
  ;;
 ios)
  [[ $device =~ ^[[:xdigit:]]{8}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{4}-[[:xdigit:]]{12}$ ]] || exit 2
  command -v xcrun >/dev/null || { echo "Xcode missing" >&2; exit 3; }
  xcrun simctl list devices booted -j | node -e '
   const list=JSON.parse(require("fs").readFileSync(0,"utf8")).devices;
   if(!Object.entries(list).some(([key,rows])=>key.includes(".iOS-")&&rows.some(x=>x.udid===process.argv[1]&&x.state==="Booted")))process.exit(3)' "$device"
  ;;
 *) exit 2 ;;
esac
command -v maestro >/dev/null || { echo "Maestro missing" >&2; exit 3; }
export EXPO_NO_TELEMETRY=1 MAESTRO_CLI_NO_ANALYTICS=1 EXPO_OFFLINE=1 EXPO_PUBLIC_GRIDEX_BATTERY_PRICE_TRIAL=true
app=$(bash "$here/prepare.sh")
cd "$app"
./node_modules/.bin/tsc --noEmit
if [[ $platform == android ]]; then
 ./node_modules/.bin/expo run:android --variant release --no-bundler --device "$device"
else
 ./node_modules/.bin/expo run:ios --configuration Release --no-bundler --device "$device"
fi
maestro --device "$device" test --format junit --output "$app/results.xml" "$here/journey.yaml"
test -s "$app/results.xml"
echo "$app/results.xml"
