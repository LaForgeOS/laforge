package com.laforgeos.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import androidx.browser.customtabs.CustomTabsIntent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Google and Microsoft sign-in, as the iPhone app's WebAuthPlugin
 * (mobile/ios/App/App/CapacitorView.swift) does it. Google refuses to sign in
 * inside an app's own web view, so the page hands the sign-in address to a
 * browser tab (Custom Tabs: Chrome, which the app can't read into). When the
 * provider sends the browser back to the app's address (com.laforgeos.app://…),
 * Android opens the app with it (the intent filter in AndroidManifest.xml) and
 * the page gets that address, with a code in it that only the page can use.
 *
 * From the page: Capacitor.nativePromise('WebAuth', 'start', { url, callbackScheme })
 * resolves { url }, or rejects with NO_CALLBACK when the browser returns
 * without a link. Only a superseded attempt is silently canceled.
 */
@CapacitorPlugin(name = "WebAuth")
public class WebAuthPlugin extends Plugin {

    // Android brings the app back before it hands over the address that
    // opened it: a return with no address yet waits this long before it
    // counts as closing the tab.
    private static final long CANCEL_AFTER_MS = 800;

    private final Handler main = new Handler(Looper.getMainLooper());
    private PluginCall pending;
    private String scheme;
    private boolean away;
    private final Runnable missingLink = () -> finish(null, "Sign-in didn't finish.", "NO_CALLBACK");

    @PluginMethod
    public void start(PluginCall call) {
        String raw = call.getString("url");
        Uri url = raw == null ? null : Uri.parse(raw);
        if (url == null || !"https".equals(url.getScheme())) {
            call.reject("Sign-in needs an https address.", "INVALID");
            return;
        }
        String back = call.getString("callbackScheme");
        if (back == null || back.isEmpty()) {
            call.reject("Sign-in needs the address to come back to.", "INVALID");
            return;
        }
        getActivity().runOnUiThread(() -> {
            // Keep the pending call and its timer on the same thread.
            if (pending != null) finish(null, "Sign-in was canceled.", "CANCELED");
            pending = call;
            scheme = back;
            away = false;
            try {
                new CustomTabsIntent.Builder().setShowTitle(true).build().launchUrl(getActivity(), url);
                away = true;
            } catch (ActivityNotFoundException noTabs) {
                // No browser that offers tabs: the browser itself.
                try {
                    getActivity().startActivity(new Intent(Intent.ACTION_VIEW, url));
                    away = true;
                } catch (ActivityNotFoundException noBrowser) {
                    finish(null, "There's no browser on this device to sign in with.", "FAILED");
                }
            }
        });
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        Uri data = intent == null ? null : intent.getData();
        if (pending == null || data == null || scheme == null || !scheme.equals(data.getScheme())) return;
        // A pairing code is its own thing (RemoteView), not the sign-in's end.
        if ("pair".equals(data.getHost())) return;
        finish(data.toString(), null, null);
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        if (pending == null || !away) return;
        main.removeCallbacks(missingLink);
        main.postDelayed(missingLink, CANCEL_AFTER_MS);
    }

    @Override
    protected void handleOnPause() {
        super.handleOnPause();
        // A brief switch to LaForge and back to the browser isn't a return.
        main.removeCallbacks(missingLink);
    }

    private void finish(String url, String error, String code) {
        main.removeCallbacks(missingLink);
        PluginCall call = pending;
        pending = null;
        scheme = null;
        away = false;
        if (call == null) return;
        if (url != null) {
            JSObject ret = new JSObject();
            ret.put("url", url);
            call.resolve(ret);
        } else {
            call.reject(error, code);
        }
    }
}
