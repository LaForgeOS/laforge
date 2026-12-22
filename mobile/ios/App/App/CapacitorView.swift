import SwiftUI
import Capacitor
import AuthenticationServices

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
    }
}

/// Google and GitHub sign-in. Google refuses to sign in inside an app's own
/// web view, so the page hands the sign-in address to Apple's sign-in sheet
/// (ASWebAuthenticationSession: Safari, which the app can't read into). When
/// the provider sends the browser back to the app's address
/// (com.laforgeos.app://…), the sheet closes and the page gets that address,
/// with the session in it.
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
