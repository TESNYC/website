import UIKit
import Capacitor
import WebKit

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate {

    var window: UIWindow?

    // Build 26 — screenshot protection (owner rule, Dec 6 2026)
    private let privacyBlurTag = 0xCA97

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Build 26 — screenshot protection (owner rule, Dec 6 2026):
        // warn the web layer when a screenshot is taken, and blur the
        // window while the screen is being captured / recorded.
        NotificationCenter.default.addObserver(self, selector: #selector(tesUserDidTakeScreenshot), name: UIApplication.userDidTakeScreenshotNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(tesScreenCaptureDidChange), name: UIScreen.capturedDidChangeNotification, object: nil)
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
