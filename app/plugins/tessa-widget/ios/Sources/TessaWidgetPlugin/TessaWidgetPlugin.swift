import Foundation
import Capacitor
import WidgetKit
import Security

/// Writes the widget snapshot JSON (built by the portal / Tower web
/// pages) where the iOS widget extension reads it, then asks WidgetKit
/// to refresh. The WIDGETS_PLAN called for App Group defaults, but the
/// App Store Connect API cannot attach a specific App Group to an App
/// ID (assignment is Developer-Portal-only, and CI has no portal
/// session), so the snapshot travels through a shared keychain access
/// group instead: both provisioning profiles already carry the team
/// keychain wildcard, so manual CI signing covers it. Constants must
/// match TessaWidget.swift in the extension.
@objc(TessaWidgetPlugin)
public class TessaWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "TessaWidgetPlugin"
    public let jsName = "TessaWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setSnapshot", returnType: CAPPluginReturnPromise)
    ]

    private let service = "com.traveleventstaffing.tessa.widget"
    private let account = "snapshot"
    private let accessGroup = "JXS987CYG7.com.traveleventstaffing.tessa.shared"

    @objc func setSnapshot(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else {
            call.reject("missing json")
            return
        }
        guard let data = json.data(using: .utf8) else {
            call.reject("json not utf8")
            return
        }
        let base: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
            kSecAttrAccessGroup as String: accessGroup,
        ]
        let attrs: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlock,
        ]
        var status = SecItemUpdate(base as CFDictionary, attrs as CFDictionary)
        if status == errSecItemNotFound {
            var add = base
            add.merge(attrs) { _, new in new }
            status = SecItemAdd(add as CFDictionary, nil)
        }
        if status != errSecSuccess {
            call.reject("keychain write failed: \(status)")
            return
        }
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }
}
