import SwiftUI
import Capacitor
import AuthenticationServices
import WebKit

public struct CapacitorView: UIViewControllerRepresentable {
    public func makeUIViewController(context: Context) -> CAPBridgeViewController {
        LaForgeBridgeViewController()
    }

    public func updateUIViewController(_ vc: CAPBridgeViewController, context: Context) {}
}

/// The app's web view, with La Forge's own native pieces registered on it.
class LaForgeBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(WebAuthPlugin())
        if let webView = webView { hideFormBar(in: webView) }
    }
}

/// iOS puts a bar over the keyboard for a web page's fields (up, down and
/// a check), and with no keyboard on screen (a hardware one) the bar alone
/// sits over the bottom of the page, on the prompt. An app has no use for
/// it: the web view's content view is given a subclass whose accessory view
/// is nothing, as Capacitor's own keyboard plugin does.
private func hideFormBar(in webView: WKWebView) {
    guard let content = webView.scrollView.subviews.first(where: { String(describing: type(of: $0)).hasPrefix("WKContent") }),
          let base: AnyClass = object_getClass(content) else { return }
    let name = "\(NSStringFromClass(base))_LaForgeNoFormBar"
    var plain: AnyClass? = NSClassFromString(name)
    if plain == nil, let made = objc_allocateClassPair(base, name, 0) {
        let getter = #selector(getter: UIResponder.inputAccessoryView)
        let none: @convention(block) (AnyObject) -> UIView? = { _ in nil }
        if let method = class_getInstanceMethod(base, getter) {
            class_addMethod(made, getter, imp_implementationWithBlock(none), method_getTypeEncoding(method))
        }
        objc_registerClassPair(made)
        plain = made
    }
    if let plain = plain { object_setClass(content, plain) }
}

/// Google and GitHub sign-in. Google refuses to sign in inside an app's own
/// web view, so the page hands the sign-in address to Apple's sign-in sheet
/// (ASWebAuthenticationSession: Safari, which the app can't read into). When
/// the provider sends the browser back to the app's address
/// (com.laforgeos.app://…), the sheet closes and the page gets that address,
/// with a code in it that only the page can use.
///
/// From the page: Capacitor.nativePromise('WebAuth', 'start', { url, callbackScheme })
/// resolves { url }, or rejects with code "CANCELED" when the person closes the sheet.
@objc(WebAuthPlugin)
public class WebAuthPlugin: CAPPlugin, CAPBridgedPlugin, ASWebAuthenticationPresentationContextProviding {
    public let identifier = "WebAuthPlugin"
    public let jsName = "WebAuth"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
    ]

    private var session: ASWebAuthenticationSession?

    @objc func start(_ call: CAPPluginCall) {
        guard let raw = call.getString("url"), let url = URL(string: raw), url.scheme == "https" else {
            call.reject("Sign-in needs an https address.", "INVALID")
            return
        }
        guard let scheme = call.getString("callbackScheme"), !scheme.isEmpty else {
            call.reject("Sign-in needs the address to come back to.", "INVALID")
            return
        }
        // The block runs once, so holding the plugin for it is fine; the
        // sheet's own handler below holds it weakly.
        DispatchQueue.main.async { [self] in
            // One sign-in at a time: a second tap ends the first.
            self.session?.cancel()
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme) { [weak self] callbackURL, error in
                self?.session = nil
                if let callbackURL = callbackURL {
                    call.resolve(["url": callbackURL.absoluteString])
                } else if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin {
                    call.reject("Sign-in was canceled.", "CANCELED")
                } else {
                    call.reject(error?.localizedDescription ?? "Sign-in didn't finish.", "FAILED")
                }
            }
            session.presentationContextProvider = self
            // A private sheet: it shares no cookies with Safari, so iOS
            // doesn't first ask to let the app use the sign-in site.
            session.prefersEphemeralWebBrowserSession = true
            self.session = session
            if !session.start() {
                self.session = nil
                call.reject("Couldn't open the sign-in sheet.", "FAILED")
            }
        }
    }

    public func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        bridge?.viewController?.view.window ?? ASPresentationAnchor()
    }
}
