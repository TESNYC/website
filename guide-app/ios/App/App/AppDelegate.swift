import UIKit
import Capacitor
import WebKit

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    // Build 26 — screenshot protection (owner rule, Dec 6 2026)
    private let privacyBlurTag = 0xCA97

    // Build 27 — secure-layer hosting (Bug 2): when true, the
    // WKWebView's layer is re-hosted inside a secure-entry text
    // field's capture-excluded layer, so screenshots and recordings
    // render the app BLACK while the app itself displays normally.
    // One-flag toggle: set to false to return to build-26 behavior
    // (detection warning + capture blur only).
    // Build 29 — the build-27 hosting guessed at the secure sublayer
    // (field.layer.sublayers?.first), set its success flag without
    // ever verifying placement, and tore down its retry timer even
    // when hosting had silently failed — so a non-engaged shield was
    // indistinguishable from an engaged one. Hosting now targets the
    // field's internal canvas layer, VERIFIES the web view's layer
    // is inside the secure subtree before claiming success, keeps
    // retrying until verified, re-asserts on every foreground, and
    // publishes the verified state to the bundle as
    // window.__TES_SHIELD__ for the Settings diagnostics line.
    private let tesSecureLayerEnabled = true
    private let tesSecureField = UITextField()
    private var tesSecureHosted = false
    private var tesEnvInjected = false
    private var tesShellTimer: Timer?
    private var tesShellTries = 0

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Build 26 — screenshot protection (owner rule, Dec 6 2026):
        // warn the web layer when a screenshot is taken, and blur the
        // window while the screen is being captured / recorded.
        NotificationCenter.default.addObserver(self, selector: #selector(tesUserDidTakeScreenshot), name: UIApplication.userDidTakeScreenshotNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(tesScreenCaptureDidChange), name: UIScreen.capturedDidChangeNotification, object: nil)
        // Build 27: once the Capacitor web view exists, tell the web
        // layer which receipt environment this is (ad-unit selection)
        // and move the web view's layer into the capture-excluded
        // secure layer (screenshot/recording blackout).
        tesShellTimer = Timer.scheduledTimer(withTimeInterval: 0.3, repeats: true) { [weak self] _ in
            self?.tesAttemptShellSetup()
        }
        return true
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
        // Build 26 — screenshot protection: app-switcher privacy cover.
        addPrivacyBlur()
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
        // Build 26 — screenshot protection: drop the privacy cover.
        removePrivacyBlur()
        // Build 29: re-assert the shield on every foreground. If the
        // web view's layer is still verified inside the secure
        // subtree, just re-publish the state; if Capacitor or UIKit
        // re-parented it, restart the setup loop to re-host.
        if tesSecureLayerEnabled {
            if let webView = findWebView(), webView.frame.width > 0, tesVerifyShield(webView) {
                tesSecureHosted = true
                tesPublishShieldState(true, to: webView)
            } else {
                tesSecureHosted = false
                if tesShellTimer == nil {
                    tesShellTries = 0
                    tesShellTimer = Timer.scheduledTimer(withTimeInterval: 0.3, repeats: true) { [weak self] _ in
                        self?.tesAttemptShellSetup()
                    }
                }
            }
        }
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        // Called when the app was launched with a url. Feel free to add additional processing here,
        // but if you want the App API to support tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(app, open: url, options: options)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

    // MARK: - Build 26 — screenshot protection (owner rule, Dec 6 2026)

    @objc private func tesUserDidTakeScreenshot() {
        findWebView()?.evaluateJavaScript("window.TES_CAPTURE_WARNING && window.TES_CAPTURE_WARNING()", completionHandler: nil)
    }

    @objc private func tesScreenCaptureDidChange() {
        if UIScreen.main.isCaptured {
            addPrivacyBlur()
        } else {
            removePrivacyBlur()
        }
    }

    /// Defensively walk the view-controller hierarchy / view tree from the
    /// window's root view controller to find the Capacitor WKWebView
    /// (no force-casts, so this compiles against the stock template).
    private func findWebView() -> WKWebView? {
        guard let root = window?.rootViewController else { return nil }
        if let found = findWebView(in: root.view) { return found }
        return findWebViewInChildren(of: root)
    }

    private func findWebViewInChildren(of viewController: UIViewController) -> WKWebView? {
        for child in viewController.children {
            if let found = findWebView(in: child.view) { return found }
            if let found = findWebViewInChildren(of: child) { return found }
        }
        return nil
    }

    private func findWebView(in view: UIView) -> WKWebView? {
        if let webView = view as? WKWebView { return webView }
        for subview in view.subviews {
            if let found = findWebView(in: subview) { return found }
        }
        return nil
    }

    // MARK: - Build 27 — receipt environment + secure-layer hosting

    /// "testflight" for TestFlight (sandbox) receipts, "appstore" for
    /// production receipts, "dev" when there is no receipt (Xcode run).
    private var tesReceiptEnv: String {
        guard let url = Bundle.main.appStoreReceiptURL else { return "dev" }
        return url.lastPathComponent == "sandboxReceipt" ? "testflight" : "appstore"
    }

    private func tesAttemptShellSetup() {
        tesShellTries += 1
        guard let webView = findWebView(), webView.frame.width > 0 else {
            if tesShellTries > 60 { tesStopShellTimer() }
            return
        }
        if !tesEnvInjected {
            webView.evaluateJavaScript("window.__TES_ENV__ = '\(tesReceiptEnv)'", completionHandler: nil)
            tesEnvInjected = true
        }
        // Build 29: with the flag off, publish an honest OFF once and stop.
        guard tesSecureLayerEnabled else {
            tesPublishShieldState(false, to: webView)
            tesStopShellTimer()
            return
        }
        // Build 29: success is claimed ONLY when placement verifies —
        // build 27 stopped this timer after the first attempt whether
        // or not hosting had actually happened.
        if tesHostWebViewSecurely(webView) {
            tesSecureHosted = true
            tesPublishShieldState(true, to: webView)
            tesStopShellTimer()
            return
        }
        tesSecureHosted = false
        if tesShellTries > 60 {
            // Gave up: say OFF — never stay silent like build 27 did.
            tesPublishShieldState(false, to: webView)
            tesStopShellTimer()
        }
    }

    private func tesStopShellTimer() {
        tesShellTimer?.invalidate()
        tesShellTimer = nil
    }

    /// Host the web view's LAYER inside the secure text field's
    /// capture-excluded canvas layer (the banking-app technique). The
    /// web view itself stays in the view hierarchy, so touch, layout
    /// and the keyboard are untouched — only its layer's parent
    /// changes, which is what the capture pipeline reads. While
    /// hosted, screenshots, screen recordings and mirroring render
    /// the app content black; the app on the device displays
    /// normally. Build 29: returns true only when tesVerifyShield
    /// confirms the layer actually landed inside the secure subtree.
    @discardableResult
    private func tesHostWebViewSecurely(_ webView: WKWebView) -> Bool {
        guard tesSecureLayerEnabled, let window = window else { return false }
        if tesVerifyShield(webView) { return true }
        let field = tesSecureField
        field.isSecureTextEntry = true
        // Build 29: give the field actual (invisible) text so the
        // secure text-rendering path — the internal canvas layer that
        // carries the capture exclusion — really engages. Build 27
        // never set any text, so that path may never have existed.
        if (field.text ?? "").isEmpty { field.text = "\u{2022}" }
        field.isUserInteractionEnabled = false
        field.backgroundColor = .clear
        field.textColor = .clear
        field.frame = window.bounds
        field.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        if field.superview !== window {
            window.insertSubview(field, at: 0)
        }
        field.setNeedsLayout()
        field.layoutIfNeeded()
        window.layoutIfNeeded()
        guard let hostLayer = tesSecureHostLayer() else { return false }
        hostLayer.addSublayer(webView.layer)
        return tesVerifyShield(webView)
    }

    /// The capture-excluded rendering lives in the field's internal
    /// canvas (the subview that draws the secure text). Prefer its
    /// layer; fall back to the field layer's last sublayer. Build 27
    /// blindly used sublayers?.first, which is not necessarily this
    /// layer — and is nil until the field has laid out in a window,
    /// which is why build 27's guard could silently return forever.
    private func tesSecureHostLayer() -> CALayer? {
        for subview in tesSecureField.subviews {
            if String(describing: type(of: subview)).contains("Canvas") {
                return subview.layer
            }
        }
        return tesSecureField.layer.sublayers?.last
    }

    /// Prove-it check: walk the superlayer chain from the web view's
    /// layer — the shield counts as engaged only if the chain reaches
    /// the secure field's layer (through the canvas host layer).
    private func tesVerifyShield(_ webView: WKWebView) -> Bool {
        var layer: CALayer? = webView.layer.superlayer
        var hops = 0
        while let current = layer, hops < 12 {
            if current === tesSecureField.layer { return true }
            layer = current.superlayer
            hops += 1
        }
        return false
    }

    /// Publish the VERIFIED shield state to the bundle. The Settings
    /// diagnostics line reads window.__TES_SHIELD__ (=== true → "ON",
    /// anything else → "OFF"), so a shield that never engaged can
    /// never masquerade as on.
    private func tesPublishShieldState(_ on: Bool, to webView: WKWebView) {
        webView.evaluateJavaScript("window.__TES_SHIELD__ = \(on ? "true" : "false")", completionHandler: nil)
    }

    /// Full-screen blur cover: shown while the screen is captured and as an
    /// app-switcher privacy cover. One tagged view, added/removed as a pair.
    private func addPrivacyBlur() {
        guard let window = window, window.viewWithTag(privacyBlurTag) == nil else { return }
        let blurView = UIVisualEffectView(effect: UIBlurEffect(style: .systemMaterial))
        blurView.frame = window.bounds
        blurView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        blurView.tag = privacyBlurTag
        window.addSubview(blurView)
    }

    private func removePrivacyBlur() {
        window?.viewWithTag(privacyBlurTag)?.removeFromSuperview()
    }

}
