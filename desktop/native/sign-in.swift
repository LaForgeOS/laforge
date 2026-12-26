// The system browser returns to the session that opened it. This also works
// when an installed copy owns laforge:// and this copy runs from source.
import AppKit
import AuthenticationServices

final class SignIn: NSObject, ASWebAuthenticationPresentationContextProviding, NSWindowDelegate {
    private let window = NSWindow(contentRect: NSMakeRect(0, 0, 360, 96),
                                  styleMask: [.titled, .closable], backing: .buffered, defer: false)
    private var session: ASWebAuthenticationSession?

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor { window }

    func start(_ url: URL) {
        window.title = "LaForge"
        window.delegate = self
        window.isReleasedWhenClosed = false
        let label = NSTextField(labelWithString: "Finish signing in with Google in your browser.")
        label.frame = NSMakeRect(16, 58, 328, 22)
        label.alignment = .center
        window.contentView?.addSubview(label)
        let cancel = NSButton(title: "Cancel", target: self, action: #selector(stop))
        cancel.frame = NSMakeRect(124, 10, 112, 32)
        window.contentView?.addSubview(cancel)
        window.center()
        window.makeKeyAndOrderFront(nil)
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: "com.laforgeos.app") { result, error in
            if let e = error as? ASWebAuthenticationSessionError, e.code == .canceledLogin { exit(0) }
            guard let result = result, result.scheme == "com.laforgeos.app", result.host == "auth",
                  result.user == nil, result.password == nil, result.port == nil, result.path.isEmpty,
                  result.fragment == nil,
                  let query = URLComponents(url: result, resolvingAgainstBaseURL: false)?.queryItems,
                  !query.contains(where: { $0.name == "error" }),
                  let code = query.first(where: { $0.name == "code" })?.value,
                  code.range(of: "^[a-zA-Z0-9._~-]{1,512}$", options: .regularExpression) != nil else { exit(1) }
            FileHandle.standardOutput.write(Data(code.utf8))
            exit(0)
        }
        self.session = session
        session.presentationContextProvider = self
        session.prefersEphemeralWebBrowserSession = true
        if !session.start() { exit(1) }
    }

    @objc func stop() { session?.cancel(); exit(0) }
    func windowWillClose(_ notification: Notification) { stop() }
}

// Both directions use private pipes. The renderer keeps the PKCE verifier.
guard let input = String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8),
      let url = URL(string: input), url.scheme == "https" else { exit(1) }
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let signIn = SignIn()
DispatchQueue.main.async { signIn.start(url) }
app.run()
