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
  var TEST_UNITS = { /* Google official test banners — always fill */
    android: "ca-app-pub-3940256099942544/6300978111",
    ios: "ca-app-pub-3940256099942544/2934735716"
  };
  var testMode = false;
  try { testMode = localStorage.getItem("tessaTestAds") === "1" || /[?&]testads=1/.test(location.search); } catch (e) {}
  var WEB_CLIENT = "ca-pub-4657968613307508";
  var WEB_SLOT = "1261797427"; /* AdSense unit "Tessa Web Desktop Banner" */

  var Cap = window.Capacitor;
  var isNative = !!(Cap && typeof Cap.isNativePlatform === "function" && Cap.isNativePlatform());
  var platform = isNative && Cap.getPlatform ? (Cap.getPlatform() || "") : "";
  var hidden = false; /* document rule */
  var typingHidden = false; /* keyboard open (Bismark Dec 14 2026) */
  var appliedHidden = false;
  var webBox = null;

  function nativeCall(method, opts) { return Cap.nativePromise("AdMob", method, opts || {}); }
  var bannerOpts = null;

  function padBody(px) { document.body.style.paddingBottom = px ? (px + "px") : ""; }

  function applyVisibility() {
    var want = hidden || typingHidden;
    if (want === appliedHidden) return;
    appliedHidden = want;
    if (want) {
      if (isNative && bannerOpts) { try { nativeCall("hideBanner").catch(function () {}); } catch (e) {} }
      else if (webBox) webBox.style.display = "none";
      padBody(0);
    } else {
      if (isNative && bannerOpts) { try { nativeCall("showBanner", bannerOpts).catch(function () {}); } catch (e) {} padBody(56); }
      else if (webBox) { webBox.style.display = ""; padBody(60); }
    }
  }
  window.TessaAds = {
    hide: function () { hidden = true; applyVisibility(); },
    show: function () { hidden = false; applyVisibility(); },
    isHidden: function () { return hidden || typingHidden; },
    testMode: function () { return testMode; },
    setTestMode: function (on) {
      try { on ? localStorage.setItem("tessaTestAds", "1") : localStorage.removeItem("tessaTestAds"); } catch (e) {}
      location.reload();
    }
  };
  /* Hide banner while typing: focus in any editable field, or the
   * visual viewport shrinking for the on-screen keyboard. Returns
   * on blur / keyboard close. Portal + Tower, app + web slot. */
  function isEditable(el) {
    if (!el) return false;
    var t = (el.tagName || "").toLowerCase();
    return t === "input" || t === "textarea" || t === "select" || el.isContentEditable === true;
  }
  var blurTimer = null;
  document.addEventListener("focusin", function (e) {
    if (!isEditable(e.target)) return;
    if (blurTimer) { clearTimeout(blurTimer); blurTimer = null; }
    typingHidden = true; applyVisibility();
  }, true);
  document.addEventListener("focusout", function () {
    if (blurTimer) clearTimeout(blurTimer);
    blurTimer = setTimeout(function () {
      if (!isEditable(document.activeElement)) { typingHidden = false; applyVisibility(); }
    }, 250);
  }, true);
  if (window.visualViewport) {
    var baseH = window.visualViewport.height;
    window.visualViewport.addEventListener("resize", function () {
      var h = window.visualViewport.height;
      if (h > baseH) baseH = h;
      if (baseH - h > 150) { typingHidden = true; applyVisibility(); }
      else if (!isEditable(document.activeElement)) { typingHidden = false; applyVisibility(); }
    });
  }

  /* ---------- Native (AdMob) ---------- */
  function bootNative() {
    /* Boot once, from the portal entry page; the native overlay then
     * rides along to the Tower inside the app. */
    if (location.pathname.indexOf("/portal/") < 0 && location.pathname.indexOf("/tower/") < 0) return;
    if (typeof Cap.nativePromise !== "function") return;
    var adId = testMode ? TEST_UNITS[platform] : UNITS[platform];
    if (!adId) return;
    bannerOpts = { adId: adId, adSize: "BANNER", position: "BOTTOM_CENTER", margin: 0, isTesting: testMode };
    Promise.resolve()
      .then(function () {
        if (platform === "ios") return Promise.race([
          nativeCall("requestTrackingAuthorization").catch(function () {}),
          new Promise(function (r) { setTimeout(r, 4000); })
        ]);
      })
      .then(function () { return nativeCall("initialize", { initializeForTesting: testMode }); })
      .then(function () { return nativeCall("showBanner", bannerOpts); })
      .then(function () { if (hidden || typingHidden) { appliedHidden = false; applyVisibility(); } else padBody(56); })
      .catch(function () {
        setTimeout(function () {
          nativeCall("showBanner", bannerOpts).then(function () { padBody(56); })
            .catch(function () { if (!testMode) bannerOpts = null; });
        }, 3000);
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
        if (!hidden && !typingHidden) { webBox.style.display = ""; padBody(60); }
      } else if (tries >= 10) {
        clearInterval(timer);
        if (webBox && webBox.parentNode) webBox.parentNode.removeChild(webBox);
        webBox = null;
      }
    }, 500);
  }

  function towerToggle() {
    if (location.pathname.indexOf("/tower/") < 0) return;
    var b = document.createElement("button");
    b.type = "button"; b.className = "ghost small"; b.id = "testAdsBtn";
    b.textContent = testMode ? "📺 Test ads ON" : "📺 Test ads";
    b.title = "Show Google test banner on this device";
    b.onclick = function () { window.TessaAds.setTestMode(!testMode); };
    var host = document.getElementById("layoutCtrls") || document.querySelector("header");
    if (host) { host.appendChild(b); if (host.id === "layoutCtrls") host.style.display = "flex"; }
  }
  function boot() {
    towerToggle();
    if (isNative) bootNative();
    else bootWeb();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
