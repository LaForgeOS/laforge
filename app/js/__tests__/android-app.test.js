/**
 * The Android app (mobile/android, Capacitor), pinned by reading its files:
 *   - it starts at https://localhost/app/: Android adds the start path to
 *     the host as it is, so the path keeps its leading slash (without it the
 *     app opened https://localhostapp/ and showed an error page),
 *   - the app's own address opens it, for the end of sign-in and for a
 *     pairing code, as on iPhone,
 *   - it can ask for the microphone, for voice and dictation,
 *   - Google and GitHub sign-in has its plugin (WebAuth), registered on the
 *     web view, under the name the page calls,
 *   - its version and build number come from the release workflow,
 *   - it is told when the connection goes and comes back,
 *   - it starts dark, with no white behind the page, and starts the page
 *     again when Android ends it,
 *   - the README names what its build needs, by the project's own numbers.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (p) => readFileSync(resolve(ROOT, p), 'utf8');
const ANDROID = 'mobile/android/app';

describe('The Android app', () => {
  it('starts at /app/, with the slash Android needs', () => {
    const config = JSON.parse(read('mobile/capacitor.config.json'));
    expect(config.appId).toBe('com.laforgeos.app');
    expect(config.server.appStartPath).toBe('/app/');
    const gradle = read(`${ANDROID}/build.gradle`);
    expect(gradle).toContain('applicationId "com.laforgeos.app"');
  });

  it('opens on the app\'s own address, which sign-in and pairing come back to', () => {
    const manifest = read(`${ANDROID}/src/main/AndroidManifest.xml`);
    const strings = read(`${ANDROID}/src/main/res/values/strings.xml`);
    expect(strings).toContain('<string name="custom_url_scheme">com.laforgeos.app</string>');
    const filter = manifest.slice(manifest.indexOf('android.intent.action.VIEW') - 100, manifest.indexOf('@string/custom_url_scheme') + 60);
    expect(filter).toContain('android.intent.category.BROWSABLE');
    expect(filter).toContain('<data android:scheme="@string/custom_url_scheme" />');
    // The page's address for the end of sign-in is that scheme.
    expect(read('app/js/lib/native-app.js')).toContain("const SCHEME = 'com.laforgeos.app';");
    // One copy of the app takes them: the link reaches the running page.
    expect(manifest).toContain('android:launchMode="singleTask"');
  });

  it('can ask for the microphone, and keeps no backup of the session', () => {
    const manifest = read(`${ANDROID}/src/main/AndroidManifest.xml`);
    expect(manifest).toContain('<uses-permission android:name="android.permission.RECORD_AUDIO" />');
    expect(manifest).toContain('android:allowBackup="false"');
    // Sign-in's browser tab: the browsers that offer one are visible to the app.
    expect(manifest).toContain('android.support.customtabs.action.CustomTabsService');
  });

  it('has the WebAuth plugin the page signs in with, registered before the web view starts', () => {
    const plugin = read(`${ANDROID}/src/main/java/com/laforgeos/app/WebAuthPlugin.java`);
    expect(plugin).toContain('@CapacitorPlugin(name = "WebAuth")');
    expect(plugin).toMatch(/@PluginMethod\s+public void start\(PluginCall call\)/);
    // Its answers are the ones NativeApp.signIn reads.
    for (const code of ['"CANCELED"', '"NO_CALLBACK"', '"INVALID"', '"FAILED"']) expect(plugin).toContain(code);
    expect(plugin).toContain('ret.put("url", url);');
    expect(read('app/js/lib/native-app.js')).toContain("cap.nativePromise('WebAuth', 'start', { url: data.url, callbackScheme: SCHEME })");
    const main = read(`${ANDROID}/src/main/java/com/laforgeos/app/MainActivity.java`);
    expect(main.indexOf('registerPlugin(WebAuthPlugin.class);')).toBeGreaterThan(-1);
    expect(main.indexOf('registerPlugin(WebAuthPlugin.class);')).toBeLessThan(main.indexOf('super.onCreate'));
  });

  it('limits the missing-link timer to a continuous visit to the app', () => {
    const plugin = read(`${ANDROID}/src/main/java/com/laforgeos/app/WebAuthPlugin.java`);
    const resume = plugin.slice(plugin.indexOf('protected void handleOnResume()'), plugin.indexOf('protected void handleOnPause()'));
    const pause = plugin.slice(plugin.indexOf('protected void handleOnPause()'), plugin.indexOf('private void finish('));
    expect(resume).toContain('main.postDelayed(missingLink, CANCEL_AFTER_MS)');
    expect(pause).toContain('main.removeCallbacks(missingLink)');
    expect(plugin.slice(plugin.indexOf('private void finish('))).toContain('main.removeCallbacks(missingLink)');
  });

  it('has the SaveFile plugin the page saves files with', () => {
    const plugin = read(`${ANDROID}/src/main/java/com/laforgeos/app/SaveFilePlugin.java`);
    expect(plugin).toContain('@CapacitorPlugin(name = "SaveFile")');
    expect(plugin).toMatch(/@PluginMethod\s+public void save\(PluginCall call\)/);
    expect(plugin).toMatch(/@ActivityCallback\s+private void placed\(PluginCall call, ActivityResult result\)/);
    expect(plugin).toContain('startActivityForResult(call, saveAs, "placed")');
    // Its answers are the ones NativeApp.save reads.
    expect(plugin).toContain('call.reject("The file was not saved.", "CANCELED");');
    // The file stays out of the state Android keeps while a place is picked:
    // it ends an app that hands it a picture there.
    expect(plugin).toMatch(/@Override\s+protected Bundle saveInstanceState\(\) \{\s+return null;/);
    expect(read('app/js/lib/native-app.js')).toContain("cap.nativePromise('SaveFile', 'save', { name, type, data: await _base64(blob) })");
    const main = read(`${ANDROID}/src/main/java/com/laforgeos/app/MainActivity.java`);
    expect(main.indexOf('registerPlugin(SaveFilePlugin.class);')).toBeGreaterThan(-1);
    expect(main.indexOf('registerPlugin(SaveFilePlugin.class);')).toBeLessThan(main.indexOf('super.onCreate'));
  });

  it('may see whether there is a connection, or the page is never told', () => {
    expect(read(`${ANDROID}/src/main/AndroidManifest.xml`)).toContain('<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />');
  });

  it('starts on one dark colour, behind the mark and behind the page', () => {
    expect(read(`${ANDROID}/src/main/res/values/colors.xml`)).toContain('<color name="start">#080808</color>');
    const styles = read(`${ANDROID}/src/main/res/values/styles.xml`);
    const style = (name) => styles.slice(styles.indexOf(`<style name="${name}"`), styles.indexOf('</style>', styles.indexOf(`<style name="${name}"`)));
    expect(style('AppTheme.NoActionBar')).toContain('<item name="android:windowBackground">@color/start</item>');
    expect(style('AppTheme.NoActionBarLaunch')).toContain('<item name="windowSplashScreenBackground">@color/start</item>');
  });

  it('starts the page again when Android ends it, instead of closing', () => {
    const main = read(`${ANDROID}/src/main/java/com/laforgeos/app/MainActivity.java`);
    expect(main).toContain('bridge.addWebViewListener(new PageLost());');
    expect(main).toMatch(/onRenderProcessGone\(WebView webView, RenderProcessGoneDetail detail\) \{\s+recreate\(\);\s+return true;/);
  });

  it('has what its build needs in the README', () => {
    const readme = read('README.md');
    const sdk = read('mobile/android/variables.gradle').match(/compileSdkVersion = (\d+)/)[1];
    const java = read(`${ANDROID}/capacitor.build.gradle`).match(/sourceCompatibility JavaVersion\.VERSION_(\d+)/)[1];
    const node = JSON.parse(read('mobile/package.json')).engines.node.match(/\d+/)[0];
    for (const need of ['npm run android', `Android SDK ${sdk}`, `Java ${java}`, `Node ${node}`, '`mobile/`']) expect(readme).toContain(need);
  });

  it('has none of the template\'s sample tests, one of which asked for another app\'s name', () => {
    for (const kind of ['test', 'androidTest']) expect(existsSync(resolve(ROOT, ANDROID, 'src', kind, 'java/com/getcapacitor')), kind).toBe(false);
  });

  it('takes its version and build number from the release workflow', () => {
    const gradle = read(`${ANDROID}/build.gradle`);
    expect(gradle).toContain("versionCode((project.findProperty('versionCode') ?: '1') as Integer)");
    expect(gradle).toContain("versionName((project.findProperty('versionName') ?: '1.0.0') as String)");
    const workflow = read('.github/workflows/android-play.yml');
    expect(workflow).toContain('-PversionCode=$(( CODE * 100 + ATTEMPT )) -PversionName="$VERSION"');
    // Signed only with the upload key from the environment.
    expect(gradle).toContain("System.getenv('ANDROID_KEYSTORE_PATH')");
    expect(workflow).toContain('export ANDROID_KEYSTORE_PATH="$RUNNER_TEMP/keys/upload.jks"');
  });
});
