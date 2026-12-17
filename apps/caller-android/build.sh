#!/usr/bin/env bash
# Android SDK 35, JDK 17+, zip. Creates a local test APK only.
set -euo pipefail
cd "$(dirname "$0")"
BT="${BUILD_TOOLS:-${ANDROID_HOME:-}/build-tools/35.0.0}"
ANDROID="${ANDROID_JAR:-${ANDROID_HOME:-}/platforms/android-35/android.jar}"
OUT=$(mktemp -d)
mkdir -p build "$OUT/classes"
java -m jdk.compiler/com.sun.tools.javac.Main -encoding UTF-8 -source 11 -target 11 -Xlint:-options -classpath "$ANDROID" -d "$OUT/classes" src/tr/isletmekontrol/caller/*.java
"$BT/aapt2" compile --dir res -o "$OUT/res.zip"
"$BT/aapt2" link -I "$ANDROID" --manifest AndroidManifest.xml -o "$OUT/app.apk" "$OUT/res.zip"
"$BT/d8" --lib "$ANDROID" --min-api 29 --output "$OUT" "$OUT"/classes/tr/isletmekontrol/caller/*.class
(cd "$OUT" && zip -q app.apk classes.dex)
"$BT/zipalign" -f -p 4 "$OUT/app.apk" "$OUT/aligned.apk"
if [[ ! -f build/debug.jks ]]; then
  keytool -genkeypair -alias androiddebugkey -keystore build/debug.jks -storepass android -keypass android -keyalg RSA -keysize 2048 -validity 365 -dname "CN=Kasa Telefonu RC Test"
fi
"$BT/apksigner" sign --ks build/debug.jks --ks-pass pass:android --out build/Kasa-Telefonu-Pilot.apk "$OUT/aligned.apk"
"$BT/apksigner" verify --verbose build/Kasa-Telefonu-Pilot.apk
"$BT/aapt2" dump permissions build/Kasa-Telefonu-Pilot.apk
