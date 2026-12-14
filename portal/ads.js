/* Tessa ads (Bismark's decisions, Dec 2 + Dec 6 2026): a small banner at
 * the bottom — revenue offsets the Twilio bill.
 *
 * APP (iOS/Android): the native AdMob banner, booted on the portal
 * AND Tower pages (Dec 14 2026, Bismark: "I want an ad on the
 * Command Tower"). The banner is a native overlay and persists
 * across in-app navigation, but booting only on the portal meant a
 * no-fill there killed the retry timer on navigation and the Tower
 * never re-asked — so every app page that loads this file boots it.
 * Real units, isTesting=false by default.
 *
 * TEST ADS (Dec 14 2026, Bismark: "I need to see it even though it
 * is a test"): while the iOS app is not store-linked, AdMob limited
 * serving means real requests mostly no-fill, so his phones showed
 * no banner at all. The Tower header carries a boss-only "Test ads"
 * toggle (app only) that sets a per-device flag; with it on, this
 * device requests Google TEST ads (isTesting=true swaps in Google's
 * demo banner unit, which always fills) so he sees real banner
 * rendering/placement. Staff devices never get the flag, and
 * production serving is untouched — the flag lives only in the
 * webview storage of the phone he toggled it on. Test ads do not
 * need ATT consent or a registered device ID.
 *
 * DESKTOP WEB (Dec 6 2026): the same slot is an AdSense unit (AdMob
 * does not run in browsers). The strip only appears once Google
 * actually fills it — until the site is approved it stays invisible,
 * so the portal never shows an empty ad box. Public pages carry the
 * AdSense loader for site verification only; no ad units are placed
 * there (public site stays ad-free).
 *
 * DOC RULE (Bismark, Dec 6 2026): no ads on documents. When a staffer
 * opens a document or receipt (signage included), the portal calls
 * TessaAds.hide(); the banner returns when they come back. */
(function () {
  var UNITS = {
    android: "ca-app-pub-4657968613307508/2830780998",
    ios: "ca-app-pub-4657968613307508/3220381978"
  };
  var WEB_CLIENT = "ca-pub-4657968613307508";
  var WEB_SLOT = "1261797427"; /* AdSense unit "Tessa Web Desktop Banner" */

  var Cap = window.Capacitor;
  var isNative = !!(Cap && typeof Cap.isNativePlatform === "function" && Cap.isNativePlatform());
  var platform = isNative && Cap.getPlatform ? (Cap.getPlatform() || "") : "";
  var hidden = false;
  var webBox = null;

  function nativeCall(method, opts) { return Cap.nativePromise("AdMob", method, opts || {}); }
  var TEST_KEY = "tessaAdTest";
  function testMode() {
    try { return localStorage.getItem(TEST_KEY) === "1"; } catch (e) { return false; }
  }
  function makeBannerOpts() {
    return { adId: UNITS[platform], adSize: "BANNER", position: "BOTTOM_CENTER", margin: 0, isTesting: testMode() };
  }
  var bannerOpts = null;
  var bannerLoaded = false;
  var bannerAttempts = 0;
  var bannerRetryTimer = null;
  var BANNER_MAX_ATTEMPTS = 20;
  var BANNER_RETRY_MS = 45000;

  function padBody(px) { document.body.style.paddingBottom = px ? (px + "px") : ""; }

  window.TessaAds = {
    hide: function () {
      if (hidden) return;
      hidden = true;
      if (isNative && bannerOpts) {
        try { nativeCall("hideBanner").catch(function () {}); } catch (e) {}
        padBody(0);
      } else if (webBox) {
        webBox.style.display = "none";
        padBody(0);
      }
    },
    show: function () {
      if (!hidden) return;
      hidden = false;
      if (isNative && bannerOpts) {
        try { nativeCall("showBanner", bannerOpts).catch(function () {}); } catch (e) {}
        if (bannerLoaded) padBody(56);
        else scheduleBannerRetry();
      } else if (webBox) {
        webBox.style.display = "";
        padBody(60);
      }
    },
    isHidden: function () { return hidden; },
    testMode: testMode,
    /* Boss-only per-device switch (Tower header toggle). Persists in
     * this device's webview storage; re-requests the banner in the
     * new mode immediately so the change is visible on the spot. */
    setTestMode: function (on) {
      try { localStorage.setItem(TEST_KEY, on ? "1" : "0"); } catch (e) {}
      if (!isNative || !UNITS[platform] || typeof Cap.nativePromise !== "function") return Promise.resolve(testMode());
      bannerOpts = makeBannerOpts();
      bannerLoaded = false;
      bannerAttempts = 0;
      if (bannerRetryTimer) { clearTimeout(bannerRetryTimer); bannerRetryTimer = null; }
      watchBannerEvents();
      return Promise.resolve()
        .then(function () { return nativeCall("removeBanner").catch(function () {}); })
        .then(function () {
          if (platform === "ios") return nativeCall("requestTrackingAuthorization").catch(function () {});
        })
        .then(function () { return nativeCall("initialize", { initializeForTesting: false }); })
        .then(function () { bannerAttempts++; return nativeCall("showBanner", bannerOpts); })
        .then(function () { scheduleBannerRetry(); return testMode(); })
        .catch(function () { scheduleBannerRetry(); return testMode(); });
    }
  };

  /* ---------- Native (AdMob) ---------- */
  /* A no-fill answer removes the native banner and nothing re-asks, so
   * one failed request used to mean no banner for the whole session
   * (seen on iOS, Dec 11 2026: limited ad serving while the iOS app is
   * not yet linked to its App Store listing makes first-request
   * no-fill likely). Retry on a timer until an ad actually loads. */
  function scheduleBannerRetry() {
    if (bannerLoaded || bannerRetryTimer || !bannerOpts) return;
    if (bannerAttempts >= BANNER_MAX_ATTEMPTS) return;
    bannerRetryTimer = setTimeout(function () {
      bannerRetryTimer = null;
      if (bannerLoaded || hidden || !bannerOpts) return;
      bannerAttempts++;
      try {
        nativeCall("showBanner", bannerOpts).catch(function () { scheduleBannerRetry(); });
      } catch (e) { scheduleBannerRetry(); }
      /* If the plugin never reports load/fail, keep the retry chain
       * alive anyway; a Loaded event stops it. */
      scheduleBannerRetry();
    }, BANNER_RETRY_MS);
  }

  var watchingEvents = false;
  function watchBannerEvents() {
    if (watchingEvents) return;
    var plugin = Cap.Plugins && Cap.Plugins.AdMob;
    if (!plugin || typeof plugin.addListener !== "function") return;
    watchingEvents = true;
    try {
      plugin.addListener("bannerAdLoaded", function () {
        bannerLoaded = true;
        if (bannerRetryTimer) { clearTimeout(bannerRetryTimer); bannerRetryTimer = null; }
        if (!hidden) padBody(56);
      });
      plugin.addListener("bannerAdFailedToLoad", function (info) {
        bannerLoaded = false;
        if (window.console && console.warn) {
          console.warn("TessaAds: banner failed to load", info && info.code, info && info.message);
        }
        if (!hidden) { padBody(0); scheduleBannerRetry(); }
      });
    } catch (e) {}
  }

  function bootNative() {
    /* Boot on portal and Tower pages alike (see header): re-asking
     * showBanner on the Tower keeps the banner + retry chain alive
     * there; the plugin replaces the existing banner view. */
    if (location.pathname.indexOf("/portal/") < 0 && location.pathname.indexOf("/tower/") < 0) return;
    if (typeof Cap.nativePromise !== "function") return;
    var adId = UNITS[platform];
    if (!adId) return;
    bannerOpts = makeBannerOpts();
    watchBannerEvents();
    Promise.resolve()
      .then(function () {
        if (platform === "ios") return nativeCall("requestTrackingAuthorization").catch(function () {});
      })
      .then(function () { return nativeCall("initialize", { initializeForTesting: false }); })
      .then(function () { bannerAttempts++; return nativeCall("showBanner", bannerOpts); })
      .then(function () { scheduleBannerRetry(); })
      .catch(function () {
        /* Initialize/show failed outright — keep retrying the banner;
         * the portal works exactly as before in the meantime. */
        scheduleBannerRetry();
      });
  }

  /* ---------- Web (AdSense) ---------- */
  function bootWeb() {
    if (!document.querySelector('script[src*="adsbygoogle.js"]')) {
      var s = document.createElement("script");
      s.id = "tessaAdsLoader";
      s.async = true;
      s.src = "https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=" + WEB_CLIENT;
      s.crossOrigin = "anonymous";
      document.head.appendChild(s);
    }

    webBox = document.createElement("div");
    webBox.id = "tessaWebAd";
    webBox.style.cssText = "position:fixed;left:0;right:0;bottom:0;height:60px;background:#111;border-top:1px solid #C9A227;z-index:1500;display:none;overflow:hidden";
    var ins = document.createElement("ins");
    ins.className = "adsbygoogle";
    ins.style.cssText = "display:block;width:100%;height:60px";
    ins.setAttribute("data-ad-client", WEB_CLIENT);
    ins.setAttribute("data-ad-slot", WEB_SLOT);
    ins.setAttribute("data-ad-format", "auto");
    ins.setAttribute("data-full-width-responsive", "true");
    webBox.appendChild(ins);
    document.body.appendChild(webBox);
    try { (window.adsbygoogle = window.adsbygoogle || []).push({}); } catch (e) {}

    /* Reveal the strip only when Google actually fills the unit;
     * until the site is approved / inventory exists, stay invisible. */
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      var filled = ins.getAttribute("data-ad-status") === "filled" || !!ins.querySelector("iframe");
      if (filled) {
        clearInterval(timer);
        if (!hidden) { webBox.style.display = ""; padBody(60); }
      } else if (tries >= 10) {
        clearInterval(timer);
        if (webBox && webBox.parentNode) webBox.parentNode.removeChild(webBox);
        webBox = null;
      }
    }, 500);
  }

  function boot() {
    if (isNative) bootNative();
    else bootWeb();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
