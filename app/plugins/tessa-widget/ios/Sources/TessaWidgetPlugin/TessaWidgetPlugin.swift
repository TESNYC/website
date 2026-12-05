import Foundation
import Capacitor
import WidgetKit

/// Writes the widget snapshot JSON (built by the portal / Tower web
/// pages) into the App Group defaults the widget extension reads,
/// then asks WidgetKit to refresh. Until the widget extension and
/// App Groups entitlement land (WIDGETS_PLAN Drop 2), the group
/// defaults are simply absent and this is a safe no-op.
@objc(TessaWidgetPlugin)
public class TessaWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TessaWidgetPlugin"
    public let jsName = "TessaWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setSnapshot", returnType: CAPPluginReturnPromise)
    ]

    @objc func setSnapshot(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else {
            call.reject("missing json")
            return
        }
        if let defaults = UserDefaults(suiteName: "group.com.traveleventstaffing.tessa") {
            defaults.set(json, forKey: "snapshot")
        }
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }
}
