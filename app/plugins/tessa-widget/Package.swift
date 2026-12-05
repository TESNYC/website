// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "TessaWidget",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "TessaWidgetPlugin", targets: ["TessaWidgetPlugin"])
    ],
    dependencies: [
        .package(name: "capacitor-ios", path: "../../node_modules/@capacitor/ios")
    ],
    targets: [
        .target(
            name: "TessaWidgetPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-ios"),
                .product(name: "Cordova", package: "capacitor-ios")
            ],
            path: "ios/Sources/TessaWidgetPlugin")
    ]
)
