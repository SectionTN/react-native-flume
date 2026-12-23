// swift-tools-version: 6.0
import PackageDescription

// React Native's Swift Package Manager autolinking resolves these paths from build/generated/autolinking/libs/ReactNativeFlume in the app.
let reactHeaders: [Target.Dependency] = [
  .product(name: "ReactHeaders", package: "ReactNative"),
  .product(name: "ReactNativeHeaders", package: "ReactNative"),
  .product(name: "ReactNativeDependenciesHeaders", package: "ReactNative"),
  .product(name: "ReactAppHeaders", package: "React-GeneratedCode"),
]

let package = Package(
  name: "ReactNativeFlume",
  platforms: [.iOS(.v15)],
  products: [
    .library(name: "ReactNativeFlume", targets: ["ReactNativeFlume"]),
  ],
  dependencies: [
    .package(name: "ReactNative", path: "../../../../xcframeworks"),
    .package(name: "React-GeneratedCode", path: "../../../ios"),
    .package(name: "RNWorklets", path: "../RNWorklets"),
  ],
  targets: [
    .target(
      name: "ReactNativeFlume",
      dependencies: reactHeaders + [.product(name: "RNWorklets", package: "RNWorklets")],
      path: ".",
      sources: ["ios", "cpp/core", "cpp/bindings", "cpp/adapter", "cpp/fabric"],
      publicHeadersPath: "ios",
      cSettings: [
        .headerSearchPath("cpp"),
        .define("RCT_NEW_ARCH_ENABLED", to: "1"),
      ],
      cxxSettings: [
        .headerSearchPath("cpp"),
        .define("RCT_NEW_ARCH_ENABLED", to: "1"),
        .define("WORKLETS_STABLE_API_TARGET", to: "\"0.14.0\""),
        // The prebuilt React is compiled this way, and the Fabric shadow node layout depends on it.
        .define("DEBUG", .when(configuration: .debug)),
        .define("NDEBUG", .when(configuration: .release)),
      ],
      linkerSettings: [
        .linkedFramework("UIKit"),
        .linkedFramework("Foundation"),
        .linkedFramework("CoreGraphics"),
        .linkedFramework("QuartzCore"),
      ]
    ),
  ],
  cxxLanguageStandard: .cxx20
)
