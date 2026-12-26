package dev.maalem.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

public class MainActivity extends BridgeActivity {

    private static final String GITHUB = "github.com";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        // github.com stays in the app for the sign-in only: a link to a pull request belongs to the browser,
        // or nothing on the screen leads back.
        getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (request.isForMainFrame() && leavesForGithub(view.getUrl(), request.getUrl())) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
                    } catch (ActivityNotFoundException ignored) {
                        // no browser on this phone: nothing to open the link with
                    }
                    return true;
                }
                return super.shouldOverrideUrlLoading(view, request);
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                back();
            }
        });
    }

    private static boolean leavesForGithub(String from, Uri to) {
        String path = to.getPath();
        return GITHUB.equals(to.getHost())
            && (from == null || !GITHUB.equals(Uri.parse(from).getHost()))
            && (path == null || !path.startsWith("/login"));
    }

    /**
     * The page says what "back" means through its history (`lib/backstack.ts` in the web interface). With nothing left
     * to close, the app goes to the background instead of closing, so that its notifications keep coming.
     */
    private void back() {
        WebView view = getBridge().getWebView();
        String server = Uri.parse(getBridge().getServerUrl()).getHost();
        String url = view.getUrl();
        if (url != null && !Uri.parse(url).getHost().equals(server)) {
            // another site (the sign-in): its own pages
            if (view.canGoBack()) view.goBack();
            else moveTaskToBack(true);
            return;
        }
        view.evaluateJavascript("!!(history.state && history.state.mdepth > 0)", (open) -> {
            if ("true".equals(open) && view.canGoBack()) view.goBack();
            else moveTaskToBack(true);
        });
    }

    /** The sign-in is a cookie, and the WebView writes them late: an app killed in the meantime would ask again. */
    @Override
    public void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
}
