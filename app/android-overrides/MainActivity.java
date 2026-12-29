package io.github.xihuanni520.pianoscorelibrary;

import android.content.Context;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        WebView webView = this.bridge != null ? this.bridge.getWebView() : null;
        if (webView != null) {
            WebSettings settings = webView.getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setBuiltInZoomControls(true);
            settings.setDisplayZoomControls(false);

            // Native Android Print / Save-as-PDF bridge for our Print Fingering Modal
            webView.addJavascriptInterface(new Object() {
                @JavascriptInterface
                public void print(final String jobName) {
                    webView.post(() -> {
                        PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                        if (pm != null) {
                            String title = (jobName != null && !jobName.trim().isEmpty())
                                    ? jobName
                                    : "我的钢琴谱库";
                            PrintDocumentAdapter adapter = webView.createPrintDocumentAdapter(title);
                            pm.print(title, adapter, new PrintAttributes.Builder().build());
                        }
                    });
                }
            }, "AndroidPrint");
        }

        // Smooth hardware/gesture Back navigation: closes modal -> returns to song list -> exits app
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView wv = bridge != null ? bridge.getWebView() : null;
                if (wv == null) {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                    return;
                }
                wv.evaluateJavascript(
                    "(function(){ return typeof window.__handleNativeBack === 'function' && window.__handleNativeBack(); })()",
                    value -> {
                        if (!"true".equals(value)) {
                            setEnabled(false);
                            getOnBackPressedDispatcher().onBackPressed();
                            setEnabled(true);
                        }
                    }
                );
            }
        });
    }
}
