import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(__dirname, "..");
const androidDir = path.join(appDir, "android");
const overridesDir = path.join(appDir, "android-overrides");

// 1. Install custom MainActivity.java (native PrintManager bridge + instant Web Audio + Back handling)
const pkgJavaDir = path.join(
  androidDir,
  "app", "src", "main", "java",
  "io", "github", "xihuanni520", "pianoscorelibrary"
);
fs.mkdirSync(pkgJavaDir, { recursive: true });
fs.copyFileSync(
  path.join(overridesDir, "MainActivity.java"),
  path.join(pkgJavaDir, "MainActivity.java")
);
console.log("[patch-android] Installed custom MainActivity.java");

// 2. Copy pre-generated Android launcher icons across all 5 mipmap densities
const resDst = path.join(androidDir, "app", "src", "main", "res");
const resSrc = path.join(overridesDir, "res");
if (fs.existsSync(resSrc)) {
  fs.cpSync(resSrc, resDst, { recursive: true, force: true });
  console.log("[patch-android] Installed custom mipmap launcher icons");
}
// Update adaptive icon background color to deep studio navy (#0e162c)
const icBgXml = path.join(resDst, "values", "ic_launcher_background.xml");
fs.mkdirSync(path.dirname(icBgXml), { recursive: true });
fs.writeFileSync(
  icBgXml,
  `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#0E162C</color>\n</resources>\n`,
  "utf8"
);

// 3. Patch AndroidManifest.xml: BLE-MIDI permissions + smooth portrait/landscape rotation
const manifestPath = path.join(androidDir, "app", "src", "main", "AndroidManifest.xml");
if (fs.existsSync(manifestPath)) {
  let xml = fs.readFileSync(manifestPath, "utf8");
  if (!xml.includes("screenOrientation")) {
    xml = xml.replace(
      "android:launchMode=\"singleTask\"",
      "android:launchMode=\"singleTask\"\n            android:screenOrientation=\"fullSensor\""
    );
  }
  if (!xml.includes("BLUETOOTH_SCAN")) {
    const blePerms = `
    <uses-permission android:name="android.permission.BLUETOOTH" android:maxSdkVersion="30" />
    <uses-permission android:name="android.permission.BLUETOOTH_ADMIN" android:maxSdkVersion="30" />
    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" android:maxSdkVersion="30" />
    <uses-permission android:name="android.permission.BLUETOOTH_SCAN" android:usesPermissionFlags="neverForLocation" />
    <uses-permission android:name="android.permission.BLUETOOTH_CONNECT" />
    <uses-feature android:name="android.hardware.bluetooth_le" android:required="false" />
`;
    xml = xml.replace("</manifest>", blePerms + "</manifest>");
  }
  fs.writeFileSync(manifestPath, xml, "utf8");
  console.log("[patch-android] Patched AndroidManifest.xml (BLE-MIDI permissions + smooth rotation)");
}

// 4. Patch android/app/build.gradle to set versionName/versionCode & release signing via env vars
const gradlePath = path.join(androidDir, "app", "build.gradle");
if (fs.existsSync(gradlePath)) {
  let g = fs.readFileSync(gradlePath, "utf8");
  g = g.replace(/versionCode\s+\d+/, "versionCode 220");
  g = g.replace(/versionName\s+"[^"]+"/, 'versionName "2.2.0"');

  if (!g.includes("signingConfigs")) {
    g = g.replace(/([ \t]*)buildTypes\s*\{/, (_, ind) => `${ind}signingConfigs {
${ind}    release {
${ind}        def ksPath = System.getenv("ANDROID_KEYSTORE_PATH")
${ind}        if (ksPath != null && new File(ksPath).exists()) {
${ind}            storeFile file(ksPath)
${ind}            storePassword System.getenv("ANDROID_KEYSTORE_PASSWORD") ?: "pianoscore2026"
${ind}            keyAlias System.getenv("ANDROID_KEY_ALIAS") ?: "pianoscore"
${ind}            keyPassword System.getenv("ANDROID_KEY_PASSWORD") ?: "pianoscore2026"
${ind}        }
${ind}    }
${ind}}
${ind}buildTypes {`);
    g = g.replace(/([ \t]*)release\s*\{(\s*\r?\n[ \t]*minifyEnabled)/, "$1release {\n$1    signingConfig signingConfigs.release$2");
  }
  fs.writeFileSync(gradlePath, g, "utf8");
  console.log("[patch-android] Configured release signing & version 2.2.0 in build.gradle");
}
