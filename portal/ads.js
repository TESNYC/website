/* Tessa app ad banner (Bismark's decision, Dec 2 2026): a small banner at
 * the bottom of the APP only — revenue offsets the Twilio bill. In a
 * regular browser this file does nothing. Inside the app it talks to the
 * native AdMob plugin through the Capacitor bridge.
 *
 * LIVE (Dec 2, 2026): real AdMob units from the Travel Event Staffing
 * AdMob account (publisher pub-4657968613307508). Real ads are for real
 * users; Bismark's own test devices are registered as test devices in
 * the AdMob console so his testing can never trip invalid-traffic rules.
 * Ad serving is limited until Google finishes the account review, which
 * completes after the payment profile (W-9 + bank) is added. */
(function () {
  var UNITS = {
    android: "ca-app-pub-4657968613307508/2830780998",
    ios: "ca-app-pub-4657968613307508/3220381978"
  };
  function boot() {
    var Cap = window.Capacitor;
    if (!Cap || typeof Cap.isNativePlatform !== "function" || !Cap.isNativePlatform()) return;
    if (typeof Cap.nativePromise !== "function") return;
    var platform = (Cap.getPlatform && Cap.getPlatform()) || "";
    var adId = UNITS[platform];
    if (!adId) return;
    function call(method, opts) { return Cap.nativePromise("AdMob", method, opts || {}); }
    Promise.resolve()
      .then(function () {
        if (platform === "ios" && call) return call("requestTrackingAuthorization").catch(function () {});
      })
      .then(function () { return call("initialize", { initializeForTesting: false }); })
      .then(function () {
        return call("showBanner", {
          adId: adId,
          adSize: "BANNER",
          position: "BOTTOM_CENTER",
          margin: 0,
          isTesting: false
        });
      })
      .then(function () {
        /* Keep the portal's own bottom buttons clear of the banner. */
        document.body.style.paddingBottom = "56px";
      })
      .catch(function () { /* No banner — the portal works exactly as before. */ });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
