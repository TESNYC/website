/* Tessa app ad banner (Bismark's decision, Dec 2 2026): a small banner at
 * the bottom of the APP only — revenue offsets the Twilio bill. In a
 * regular browser this file does nothing. Inside the app it talks to the
 * native AdMob plugin through the Capacitor bridge.
 *
 * NOW: Google TEST ads (they pay nothing — they prove placement).
 * GO LIVE: swap the two TEST unit ids below for the real ones from
 * Bismark's AdMob account, and the TEST app ids in the native projects
 * (AndroidManifest.xml / Info.plist) for the real app ids. */
(function () {
  var TEST_UNITS = {
    android: "ca-app-pub-3940256099942544/6300978111",
    ios: "ca-app-pub-3940256099942544/2934735716"
  };
  function boot() {
    var Cap = window.Capacitor;
    if (!Cap || typeof Cap.isNativePlatform !== "function" || !Cap.isNativePlatform()) return;
    if (typeof Cap.nativePromise !== "function") return;
    var platform = (Cap.getPlatform && Cap.getPlatform()) || "";
    var adId = TEST_UNITS[platform];
    if (!adId) return;
    function call(method, opts) { return Cap.nativePromise("AdMob", method, opts || {}); }
    Promise.resolve()
      .then(function () {
        if (platform === "ios" && call) return call("requestTrackingAuthorization").catch(function () {});
      })
      .then(function () { return call("initialize", { initializeForTesting: true }); })
      .then(function () {
        return call("showBanner", {
          adId: adId,
          adSize: "BANNER",
          position: "BOTTOM_CENTER",
          margin: 0,
          isTesting: true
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
