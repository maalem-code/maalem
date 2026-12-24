package dev.maalem.app;

import android.webkit.CookieManager;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    /** The sign-in is a cookie, and the WebView writes them late: an app killed in the meantime would ask again. */
    @Override
    public void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }
}
