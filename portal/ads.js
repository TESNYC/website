/* Tessa ads (Bismark's decisions, Dec 2 + Dec 6 2026): a small banner at
 * the bottom — revenue offsets the Twilio bill.
 *
 * APP (iOS/Android): the native AdMob banner, booted from the portal
 * page only (the banner is a native overlay; it persists across in-app
 * navigation, so Tower pages inside the app are covered without
 * booting it again). Real units, isTesting=false; real ads are for
 * real users — Bismark's own test devices are registered as test
 * devices in the AdMob console.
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
    isHidden: function () { return hidden; }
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

  function watchBannerEvents() {
    var plugin = Cap.Plugins && Cap.Plugins.AdMob;
    if (!plugin || typeof plugin.addListener !== "function") return;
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
    /* Boot once, from the portal entry page; the native overlay then
     * rides along to the Tower inside the app. */
    if (location.pathname.indexOf("/portal/") < 0) return;
    if (typeof Cap.nativePromise !== "function") return;
    var adId = UNITS[platform];
    if (!adId) return;
    bannerOpts = { adId: adId, adSize: "BANNER", position: "BOTTOM_CENTER", margin: 0, isTesting: false };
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
