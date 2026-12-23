#!/usr/bin/env bash
# Runs the mobile demos' suites on this machine, as the Mobile workflow does in CI: checks what is
# needed, starts an Android emulator when no device is connected, builds the app's APK when it is
# missing, and runs the suites through Appium against the demo API.
#
#   scripts/mobile.sh [rn|flutter|shop|all] [--only <suite>] [--rebuild] [--keep-emulator]
#
# rn and flutter are the apps with every kind of form; shop is the store's app for its customers,
# whose suites are in examples/demo-qa/mobile, beside the API's and the dashboard's.
#
# --only runs the suites whose file name holds <suite>: `rn --only signup --keep-emulator`.
#
# It installs nothing globally: for anything missing it says what to run. Environment:
#   ANDROID_HOME     the Android SDK (default: ~/Library/Android/sdk on macOS, ~/Android/Sdk)
#   SPECTARUM_AVD    the emulator to start (default: spectarum-api34, made when missing)
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
apps=()
rebuild=false
keep=false
only=()
while [ $# -gt 0 ]; do
  arg="$1"
  shift
  case "$arg" in
    rn | flutter | shop) apps+=("$arg") ;;
    all) apps=(rn flutter shop) ;;
    --rebuild) rebuild=true ;;
    --keep-emulator) keep=true ;;
    --only)
      [ $# -gt 0 ] || { echo "--only needs a suite, such as signup" >&2; exit 2; }
      only=("$1")
      shift
      ;;
    -h | --help)
      sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg (try --help)" >&2
      exit 2
      ;;
  esac
done
[ ${#apps[@]} -gt 0 ] || apps=(rn)

missing=()
need() { missing+=("$1"); }

# --- The Android SDK -------------------------------------------------------------------------
if [ "$(uname -s)" = Darwin ]; then default_sdk="$HOME/Library/Android/sdk"; else default_sdk="$HOME/Android/Sdk"; fi
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$default_sdk}}"
adb="$sdk/platform-tools/adb"
emulator="$sdk/emulator/emulator"
sdkmanager="$sdk/cmdline-tools/latest/bin/sdkmanager"
avdmanager="$sdk/cmdline-tools/latest/bin/avdmanager"
if [ ! -d "$sdk" ]; then
  need "the Android SDK: install Android Studio, or the command-line tools, and set ANDROID_HOME (looked in $sdk)"
else
  [ -x "$adb" ] || need "adb: $sdkmanager \"platform-tools\""
  [ -x "$emulator" ] || need "the emulator: $sdkmanager \"emulator\""
fi
export ANDROID_HOME="$sdk"

# --- JDK 17 or later, Appium and its UiAutomator2 driver ---------------------------------------
java_major="$(java -version 2>&1 | sed -n 's/.*version "\([0-9]*\).*/\1/p' | head -1)"
if [ -z "$java_major" ] || [ "$java_major" -lt 17 ]; then
  need "JDK 17 or later (found: ${java_major:-none}); e.g. Temurin 17"
fi
if ! command -v appium > /dev/null; then
  need "Appium: npm install -g appium@4.0.2 && appium driver install uiautomator2@10.4.1"
elif ! grep -q uiautomator2 <<< "$(appium driver list --installed 2>&1)"; then
  need "the UiAutomator2 driver: appium driver install uiautomator2@10.4.1"
fi
for app in "${apps[@]}"; do
  if [ "$app" = flutter ] && ! command -v flutter > /dev/null; then
    need "Flutter 3.50.1 (CI's version): https://docs.flutter.dev/get-started/install"
  fi
done
command -v pnpm > /dev/null || need "pnpm 10: corepack enable"

if [ ${#missing[@]} -gt 0 ]; then
  echo "Missing:" >&2
  printf '  - %s\n' "${missing[@]}" >&2
  exit 1
fi

# --- A device: the one connected, or an emulator started here -----------------------------------
started=""
# shellcheck disable=SC2329 # Run by the trap below.
stop_emulator() {
  if [ -n "$started" ] && [ "$keep" = false ]; then
    echo "Stopping the emulator"
    "$adb" -s "$started" emu kill > /dev/null 2>&1 || true
  fi
}
trap stop_emulator EXIT

devices() { "$adb" devices | awk 'NR > 1 && $2 == "device" { print $1 }'; }

if [ -n "$(devices)" ]; then
  echo "Using the connected device: $(devices | head -1)"
else
  avd="${SPECTARUM_AVD:-spectarum-api34}"
  if ! grep -qx "$avd" <<< "$("$emulator" -list-avds)"; then
    case "$(uname -m)" in arm64 | aarch64) abi=arm64-v8a ;; *) abi=x86_64 ;; esac
    image="system-images;android-34;google_apis;$abi"
    if [ ! -x "$avdmanager" ]; then
      echo "No emulator named $avd, and no avdmanager to make one: install the SDK's command-line tools, or set SPECTARUM_AVD to an emulator you have ($("$emulator" -list-avds | tr '\n' ' '))." >&2
      exit 1
    fi
    if [ ! -d "$sdk/system-images/android-34/google_apis/$abi" ]; then
      echo "No emulator named $avd. Its system image is missing; install it with:" >&2
      echo "  $sdkmanager \"$image\"" >&2
      exit 1
    fi
    echo "Making the emulator $avd ($image)"
    echo no | "$avdmanager" create avd --name "$avd" --package "$image" --device pixel_6 > /dev/null
  fi
  echo "Starting the emulator $avd (its log: $root/emulator.log)"
  "$emulator" -avd "$avd" -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect \
    > "$root/emulator.log" 2>&1 &
  "$adb" wait-for-device
  started="$(devices | head -1)"
  for _ in $(seq 1 180); do
    [ "$("$adb" -s "$started" shell getprop sys.boot_completed 2> /dev/null | tr -d '\r')" = 1 ] && break
    sleep 2
  done
  if [ "$("$adb" -s "$started" shell getprop sys.boot_completed 2> /dev/null | tr -d '\r')" != 1 ]; then
    echo "The emulator did not finish starting in 6 minutes; see emulator.log" >&2
    exit 1
  fi
  # As CI does: animations make taps land on views that are still moving.
  for setting in window_animation_scale transition_animation_scale animator_duration_scale; do
    "$adb" -s "$started" shell settings put global "$setting" 0
  done
fi

# --- The packages, each app's APK, and the suites -------------------------------------------------
if [ ! -f "$root/packages/appium/dist/index.js" ] || [ "$rebuild" = true ]; then
  echo "Building the packages"
  (cd "$root" && pnpm install --frozen-lockfile && pnpm build)
fi

# The APKs are built for the device's own CPU type only: each one more takes longer.
device="$(devices | head -1)"
abi="$("$adb" -s "$device" shell getprop ro.product.cpu.abi | tr -d '\r')"
case "$abi" in
  arm64-v8a) flutter_target=android-arm64 ;;
  armeabi-v7a) flutter_target=android-arm ;;
  *) flutter_target=android-x64 ;;
esac

status=0
for app in "${apps[@]}"; do
  e2e=scripts/e2e.sh
  if [ "$app" = rn ] || [ "$app" = shop ]; then
    dir="$root/examples/demo-mobile-rn"
    source="$dir/app"
    if [ "$app" = shop ]; then
      dir="$root/examples/demo-qa"
      source="$root/examples/demo-shop-app/app"
      e2e=mobile/e2e.sh
    fi
    apk="$source/android/app/build/outputs/apk/release/app-release.apk"
    build() {
      cd "$source"
      npm ci --no-audit --no-fund
      npx expo prebuild --platform android --no-install
      cd android && ./gradlew assembleRelease "-PreactNativeArchitectures=$abi"
    }
  else
    dir="$root/examples/demo-mobile-flutter"
    apk="$dir/app/build/app/outputs/flutter-apk/app-release.apk"
    build() {
      cd "$dir/app"
      flutter build apk --release --target-platform "$flutter_target"
    }
  fi
  if [ ! -f "$apk" ] || [ "$rebuild" = true ]; then
    echo "Building the $app app's APK"
    (build)
  fi
  # Appium keeps an installed app of the same version, which would be the one before a rebuild.
  echo "Installing the $app app"
  "$adb" -s "$device" install -r "$apk" > /dev/null
  echo "Running the $app suites"
  if ! APP_PATH="$apk" "$dir/$e2e" ${only[@]+"${only[@]}"}; then
    status=1
    echo "The $app suites failed. Appium's log: $dir/appium.log; each failed case's screenshot and page source: $dir/test-results/appium/" >&2
  fi
done
exit "$status"
