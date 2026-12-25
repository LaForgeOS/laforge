package com.laforgeos.app;

import android.os.Bundle;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

/** The app's web view, with La Forge's own native pieces registered on it. */
public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(WebAuthPlugin.class);
        registerPlugin(SaveFilePlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        if (bridge != null) bridge.addWebViewListener(new PageLost());
    }

    /**
     * Android may end the page inside the app on its own, to get memory back.
     * Left unanswered, that ends the whole app: here the page starts again,
     * with the chats it had saved.
     */
    private class PageLost extends WebViewListener {

        @Override
        public boolean onRenderProcessGone(WebView webView, RenderProcessGoneDetail detail) {
            recreate();
            return true;
        }
    }
}
