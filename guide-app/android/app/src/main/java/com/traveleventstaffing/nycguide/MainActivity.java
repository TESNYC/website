package com.tesacademy.nycguideprep;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        // Build 26 — FLAG_SECURE: block screenshots/recording (owner rule)
        getWindow().setFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE, android.view.WindowManager.LayoutParams.FLAG_SECURE);
        // Build 27 — tell the web layer which store environment this is
        // so the ad bridge picks Google's sample units for sideload /
        // internal builds and the owner's live units only for real
        // Play Store installs (installer == com.android.vending).
        final android.os.Handler tesHandler = new android.os.Handler(android.os.Looper.getMainLooper());
        final Runnable tesTask = new Runnable() {
            private int tries = 0;
            @Override
            public void run() {
                try {
                    if (getBridge() != null && getBridge().getWebView() != null) {
                        String installer = null;
                        try { installer = getPackageManager().getInstallerPackageName(getPackageName()); } catch (Exception ignored) {}
                        final String env = "com.android.vending".equals(installer) ? "appstore" : "dev";
                        getBridge().getWebView().evaluateJavascript("window.__TES_ENV__ = '" + env + "'", null);
                        return;
                    }
                } catch (Exception ignored) {}
                if (++tries < 40) tesHandler.postDelayed(this, 300);
            }
        };
        tesHandler.postDelayed(tesTask, 300);
    }
}
