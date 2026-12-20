// La Forge's computer-control helper for macOS.
//
// The desktop app (computer-host.js) starts it and speaks to it in lines of
// JSON on stdin and stdout: one request a line, { "id": 1, "cmd": "...", ... },
// and one answer a line, { "id": 1, "ok": true, ... } or { "id": 1, "ok":
// false, "error": "..." }. It posts mouse and keyboard events with CGEvent and
// reads which app is where. It decides nothing: which apps may be used, and
// how, is the app's call. It only refuses an action when the app it was
// approved for is no longer the one that would get it (expectPid).
//
// Coordinates are global display points, origin at the top left of the main
// display, as Electron's screen module and CGEvent both use.
//
// Posting events needs Accessibility permission for the app that started
// this helper (macOS asks for La Forge, not for the helper).

import AppKit
import ApplicationServices
import Carbon.HIToolbox
import Foundation

let ownPid = getpid()
let parentPid = getppid()
let out = FileHandle.standardOutput

func send(_ obj: [String: Any]) {
  guard var data = try? JSONSerialization.data(withJSONObject: obj, options: []) else { return }
  data.append(0x0a)
  out.write(data)
}

struct Fail: Error { let message: String }

func num(_ v: Any?) -> Double? {
  if let n = v as? NSNumber { return n.doubleValue }
  return nil
}

func point(_ req: [String: Any], _ key: String = "x", _ key2: String = "y") throws -> CGPoint {
  guard let x = num(req[key]), let y = num(req[key2]), x.isFinite, y.isFinite else { throw Fail(message: "A point needs x and y.") }
  return CGPoint(x: x, y: y)
}

func flags(_ req: [String: Any]) -> CGEventFlags {
  let raw = UInt64(num(req["flags"]) ?? 0)
  return CGEventFlags(rawValue: raw)
}

func appInfo(_ pid: pid_t) -> [String: Any] {
  var info: [String: Any] = ["pid": Int(pid)]
  if let app = NSRunningApplication(processIdentifier: pid) {
    if let b = app.bundleIdentifier { info["bundleId"] = b }
    if let n = app.localizedName { info["name"] = n }
    if let u = app.bundleURL { info["path"] = u.path }
  }
  return info
}

func frontmostPid() -> pid_t? {
  return NSWorkspace.shared.frontmostApplication?.processIdentifier
}

// The app that would get a click at a point. The menu bar belongs to the
// app in front.
func pidAt(_ p: CGPoint) -> pid_t? { return hitAt(p).pid }

// The window a mouse-down at a point would hit, as the window server itself
// decides it: its owner and its layer. The list of windows on screen can't
// say this. Some cover the whole display and let every click through (the
// Dock's, and Notification Center's while a banner shows), and the pointer
// is a window too: going by the list, those were the app at every point
// under them, and a click meant for the app beneath was asked about, and
// approved, as theirs. nil when the window server names no window.
var askedWindowServer = false
func windowAt(_ p: CGPoint) -> (pid: pid_t, owner: String, layer: Int)? {
  // AppKit asks the window server, and can only once its app object exists.
  // Nothing shows for it: the helper has no Dock icon and never comes forward.
  if !askedWindowServer { _ = NSApplication.shared.setActivationPolicy(.prohibited); askedWindowServer = true }
  // AppKit counts up from the bottom of the main display, CGEvent down from its top.
  let top = CGDisplayBounds(CGMainDisplayID()).height
  let n = NSWindow.windowNumber(at: NSPoint(x: p.x, y: top - p.y), belowWindowWithWindowNumber: 0)
  guard n > 0,
        let list = CGWindowListCopyWindowInfo([.optionIncludingWindow], CGWindowID(n)) as? [[String: Any]],
        let w = list.first, let owner = num(w[kCGWindowOwnerPID as String]) else { return nil }
  return (pid_t(owner), w[kCGWindowOwnerName as String] as? String ?? "", Int(num(w[kCGWindowLayer as String]) ?? 0))
}

// The same, and whether the point is in the menu bar (the window server's
// own window): its commands do what keys do, so the app says so.
func hitAt(_ p: CGPoint) -> (pid: pid_t?, menuBar: Bool) {
  guard let w = windowAt(p) else { return (nil, false) }
  // The desktop itself, whichever of its windows it is: Finder draws it.
  if w.layer <= Int(CGWindowLevelForKey(.desktopIconWindow)) {
    return (NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.finder").first?.processIdentifier, false)
  }
  if w.owner == "Window Server" { return (menuBarOwner(p) ?? frontmostPid(), true) }
  return (w.pid, false)
}

// The menu bar is one window, but not one app's: the menus on the left are
// the app in front's, and each item on the right (Wi-Fi, the clock, another
// app's icon) belongs to the app that put it there. Accessibility says whose
// the thing under the point is; nil when it can't (no permission yet, or
// nothing there), and the caller falls back to the app in front.
func menuBarOwner(_ p: CGPoint) -> pid_t? {
  guard AXIsProcessTrusted() else { return nil }
  let sys = AXUIElementCreateSystemWide()
  AXUIElementSetMessagingTimeout(sys, 0.5)
  var el: AXUIElement?
  guard AXUIElementCopyElementAtPosition(sys, Float(p.x), Float(p.y), &el) == .success, let found = el else { return nil }
  var pid: pid_t = 0
  guard AXUIElementGetPid(found, &pid) == .success, pid > 0 else { return nil }
  return pid
}

// The app that has the keyboard. That is the app in front, except when a
// panel takes the keys without its app coming forward (Spotlight, a
// launcher, a menu bar item's window): what is typed then goes to the
// panel. Accessibility says which app it is; the app in front when it
// can't say.
func keyboardPid() -> pid_t? {
  if AXIsProcessTrusted() {
    let sys = AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(sys, 0.5)
    var v: CFTypeRef?
    if AXUIElementCopyAttributeValue(sys, kAXFocusedApplicationAttribute as CFString, &v) == .success,
       let raw = v, CFGetTypeID(raw) == AXUIElementGetTypeID() {
      var pid: pid_t = 0
      if AXUIElementGetPid(raw as! AXUIElement, &pid) == .success, pid > 0 { return pid }
    }
  }
  return frontmostPid()
}

// Refuses when the app that would get the input is not the one approved.
// For the keyboard that is two questions, and both must name the approved
// app: which app is in front, as it always was, and which app has the keys.
func expect(_ req: [String: Any], at p: CGPoint?) throws {
  guard let want = num(req["expectPid"]) else { return }
  let asked = p != nil ? [pidAt(p!)] : [frontmostPid(), keyboardPid()]
  for got in asked where got == nil || Int(got!) != Int(want) {
    let name = got.flatMap { NSRunningApplication(processIdentifier: $0)?.localizedName } ?? "another app"
    throw Fail(message: "EMOVED:" + name)
  }
}

let source = CGEventSource(stateID: .hidSystemState)

func post(_ e: CGEvent?) { e?.post(tap: .cghidEventTap) }
func pause(_ ms: Double) { usleep(useconds_t(max(0, ms) * 1000)) }

func cursor() -> CGPoint { return CGEvent(source: nil)?.location ?? .zero }

func move(_ p: CGPoint, _ f: CGEventFlags = []) {
  let e = CGEvent(mouseEventSource: source, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left)
  e?.flags = f
  post(e)
}

func buttonTypes(_ name: String) -> (CGEventType, CGEventType, CGEventType, CGMouseButton) {
  switch name {
  case "right": return (.rightMouseDown, .rightMouseUp, .rightMouseDragged, .right)
  case "middle": return (.otherMouseDown, .otherMouseUp, .otherMouseDragged, .center)
  default: return (.leftMouseDown, .leftMouseUp, .leftMouseDragged, .left)
  }
}

func click(_ p: CGPoint, button: String, count: Int, _ f: CGEventFlags) {
  let (down, up, _, btn) = buttonTypes(button)
  move(p, f)
  pause(30)
  for i in 1...max(1, min(3, count)) {
    let d = CGEvent(mouseEventSource: source, mouseType: down, mouseCursorPosition: p, mouseButton: btn)
    d?.setIntegerValueField(.mouseEventClickState, value: Int64(i))
    d?.flags = f
    post(d)
    let u = CGEvent(mouseEventSource: source, mouseType: up, mouseCursorPosition: p, mouseButton: btn)
    u?.setIntegerValueField(.mouseEventClickState, value: Int64(i))
    u?.flags = f
    post(u)
    if i < count { pause(60) }
  }
}

func drag(from a: CGPoint, to b: CGPoint, _ f: CGEventFlags) {
  move(a, f)
  pause(40)
  let d = CGEvent(mouseEventSource: source, mouseType: .leftMouseDown, mouseCursorPosition: a, mouseButton: .left)
  d?.flags = f
  post(d)
  pause(60)
  let steps = 12
  for i in 1...steps {
    let t = Double(i) / Double(steps)
    let p = CGPoint(x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t)
    let m = CGEvent(mouseEventSource: source, mouseType: .leftMouseDragged, mouseCursorPosition: p, mouseButton: .left)
    m?.flags = f
    post(m)
    pause(15)
  }
  let u = CGEvent(mouseEventSource: source, mouseType: .leftMouseUp, mouseCursorPosition: b, mouseButton: .left)
  u?.flags = f
  post(u)
}

func scroll(_ p: CGPoint, dx: Int32, dy: Int32, _ f: CGEventFlags) {
  move(p, f)
  pause(30)
  // A line at a time, as a wheel turns, so apps that count clicks see each.
  let n = max(abs(dx), abs(dy))
  for _ in 0..<n {
    let e = CGEvent(scrollWheelEvent2Source: source, units: .line, wheelCount: 2,
                    wheel1: dy == 0 ? 0 : (dy > 0 ? 1 : -1), wheel2: dx == 0 ? 0 : (dx > 0 ? 1 : -1), wheel3: 0)
    e?.flags = f
    post(e)
    pause(12)
  }
}

// A shortcut is a letter, not a place on the keyboard: "cmd+z" must press
// the key that says Z, which sits elsewhere on a French or German keyboard
// than on a US one, and anywhere at all on Dvorak. This is the key that
// gives `ch` on a layout, with cmd held or not (Dvorak with QWERTY shortcuts
// answers differently). The number pad is left out, so a digit or sign is
// the main keyboard's or none. nil when the layout has no such key
// unshifted: the caller then uses the US position.
var layoutMaps: [String: [String: CGKeyCode]] = [:]
let NUMBER_PAD: Set<Int> = [65, 67, 69, 71, 75, 76, 78, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92]

func inputSource(_ id: String?) -> TISInputSource? {
  guard let id = id else { return TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue() }
  let filter = [kTISPropertyInputSourceID as String: id] as CFDictionary
  guard let list = TISCreateInputSourceList(filter, true)?.takeRetainedValue() as? [TISInputSource] else { return nil }
  return list.first
}

func layoutKeyCode(_ ch: String, cmd: Bool, layout: String? = nil) -> CGKeyCode? {
  guard let src = inputSource(layout) else { return nil }
  var id = layout ?? ""
  if layout == nil, let raw = TISGetInputSourceProperty(src, kTISPropertyInputSourceID) {
    id = Unmanaged<CFString>.fromOpaque(raw).takeUnretainedValue() as String
  }
  let cacheKey = id + (cmd ? "|cmd" : "|")
  if layoutMaps[cacheKey] == nil {
    var map: [String: CGKeyCode] = [:]
    if let raw = TISGetInputSourceProperty(src, kTISPropertyUnicodeKeyLayoutData) {
      let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
      data.withUnsafeBytes { (buf: UnsafeRawBufferPointer) in
        guard let kl = buf.baseAddress?.assumingMemoryBound(to: UCKeyboardLayout.self) else { return }
        let mods = UInt32(cmd ? (cmdKey >> 8) & 0xff : 0)
        for code in 0..<127 where !NUMBER_PAD.contains(code) {
          var dead: UInt32 = 0
          var len = 0
          var chars = [UniChar](repeating: 0, count: 4)
          let err = UCKeyTranslate(kl, UInt16(code), UInt16(kUCKeyActionDown), mods, UInt32(LMGetKbdType()),
                                   OptionBits(kUCKeyTranslateNoDeadKeysBit), &dead, 4, &len, &chars)
          guard err == noErr, len == 1, chars[0] > 0x20, chars[0] != 0x7f else { continue }
          let s = String(utf16CodeUnits: chars, count: 1).lowercased()
          if map[s] == nil { map[s] = CGKeyCode(code) }
        }
      }
    }
    layoutMaps[cacheKey] = map
  }
  return layoutMaps[cacheKey]?[ch.lowercased()]
}

func key(_ code: CGKeyCode, _ f: CGEventFlags) {
  let d = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: true)
  d?.flags = f
  post(d)
  let u = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false)
  u?.flags = f
  post(u)
}

// Text goes in as Unicode, a few characters an event; line breaks and tabs
// as their keys, which every app takes.
func typeText(_ s: String) {
  var chunk: [UniChar] = []
  func flush() {
    guard !chunk.isEmpty else { return }
    let d = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true)
    d?.flags = []
    d?.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk)
    post(d)
    let u = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false)
    u?.flags = []
    u?.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk)
    post(u)
    chunk.removeAll()
    pause(8)
  }
  for ch in s {
    if ch == "\n" || ch == "\r\n" || ch == "\r" { flush(); key(36, []); pause(8); continue }
    if ch == "\t" { flush(); key(48, []); pause(8); continue }
    let units = Array(String(ch).utf16)
    if chunk.count + units.count > 16 { flush() }
    chunk.append(contentsOf: units)
  }
  flush()
}

func axString(_ el: AXUIElement, _ attr: String) -> String? {
  var v: CFTypeRef?
  guard AXUIElementCopyAttributeValue(el, attr as CFString, &v) == .success, let s = v as? String else { return nil }
  return s
}

// What has the keyboard, in the app that has it: enough to tell a password
// or card field. `none` when the app says that nothing has it. When the app
// doesn't say (it isn't answering, or tells Accessibility nothing of its
// fields) that is an error, not an empty answer: the app must not take it
// for a field that is safe to type in.
func focusInfo() throws -> [String: Any] {
  var info: [String: Any] = [:]
  guard let pid = keyboardPid() else { throw Fail(message: "No app has the keyboard.") }
  info["pid"] = Int(pid)
  if let name = NSRunningApplication(processIdentifier: pid)?.localizedName { info["app"] = name }
  let app = AXUIElementCreateApplication(pid)
  var v: CFTypeRef?
  let err = AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute as CFString, &v)
  if err == .noValue { info["none"] = true; return info }
  guard err == .success, let raw = v, CFGetTypeID(raw) == AXUIElementGetTypeID() else {
    throw Fail(message: "The app did not say which field has the keyboard.")
  }
  let el = raw as! AXUIElement
  for (k, attr) in [("role", kAXRoleAttribute), ("subrole", kAXSubroleAttribute), ("title", kAXTitleAttribute),
                    ("description", kAXDescriptionAttribute), ("placeholder", kAXPlaceholderValueAttribute as String),
                    ("identifier", kAXIdentifierAttribute as String), ("help", kAXHelpAttribute)] {
    if let s = axString(el, attr as String) { info[k] = String(s.prefix(200)) }
  }
  // The label a form puts beside the field.
  var t: CFTypeRef?
  if AXUIElementCopyAttributeValue(el, kAXTitleUIElementAttribute as CFString, &t) == .success, let titleEl = t {
    if let s = axString(titleEl as! AXUIElement, kAXValueAttribute as String) { info["label"] = String(s.prefix(200)) }
  }
  return info
}

func findApp(_ name: String) -> URL? {
  // A name or a bundle id, never a path: only what is installed in the
  // folders below, or is running, can be opened.
  if name.contains("/") || name.contains("..") { return nil }
  let ws = NSWorkspace.shared
  if name.contains("."), !name.contains("/"), let u = ws.urlForApplication(withBundleIdentifier: name) { return u }
  let fm = FileManager.default
  let home = fm.homeDirectoryForCurrentUser.path
  let dirs = ["/Applications", "/System/Applications", "/System/Applications/Utilities", "/Applications/Utilities", home + "/Applications"]
  let want = name.lowercased().replacingOccurrences(of: ".app", with: "")
  for d in dirs {
    let direct = URL(fileURLWithPath: d).appendingPathComponent(name.hasSuffix(".app") ? name : name + ".app")
    if fm.fileExists(atPath: direct.path) { return direct }
  }
  // Case and the shown name ("System Settings" is com.apple.systempreferences).
  for d in dirs {
    guard let items = try? fm.contentsOfDirectory(atPath: d) else { continue }
    for item in items where item.hasSuffix(".app") {
      let url = URL(fileURLWithPath: d).appendingPathComponent(item)
      if item.lowercased().replacingOccurrences(of: ".app", with: "") == want { return url }
      if let b = Bundle(url: url), let shown = (b.localizedInfoDictionary?["CFBundleDisplayName"] ?? b.infoDictionary?["CFBundleDisplayName"] ?? b.infoDictionary?["CFBundleName"]) as? String,
         shown.lowercased() == want { return url }
    }
  }
  // An app that is running, by the name it shows: Finder, and apps kept
  // somewhere else (a folder inside Applications, say).
  for app in ws.runningApplications where app.activationPolicy == .regular {
    if let shown = app.localizedName, shown.lowercased() == want, let url = app.bundleURL, url.pathExtension == "app" { return url }
  }
  // Where Finder and a few of the system's own apps live (Archive Utility).
  // Last, and by file name only, so a name finds an app in Applications first.
  for d in ["/System/Library/CoreServices", "/System/Library/CoreServices/Applications"] {
    let direct = URL(fileURLWithPath: d).appendingPathComponent(name.hasSuffix(".app") ? name : name + ".app")
    if fm.fileExists(atPath: direct.path) { return direct }
  }
  return nil
}

func handle(_ req: [String: Any]) throws -> [String: Any] {
  let cmd = req["cmd"] as? String ?? ""
  switch cmd {
  case "info":
    return ["trusted": AXIsProcessTrusted(), "pid": Int(ownPid)]
  case "frontmost":
    guard let pid = frontmostPid() else { return [:] }
    return appInfo(pid)
  case "appAt":
    let p = try point(req)
    let hit = hitAt(p)
    guard let pid = hit.pid else { return [:] }
    var info = appInfo(pid)
    if hit.menuBar { info["menuBar"] = true }
    return info
  case "cursor":
    let c = cursor()
    return ["x": Double(c.x), "y": Double(c.y)]
  case "focus":
    return try focusInfo()
  case "resolve":
    guard let name = req["name"] as? String, !name.isEmpty, let url = findApp(name) else { throw Fail(message: "ENOAPP") }
    let b = Bundle(url: url)
    var info: [String: Any] = ["path": url.path]
    if let id = b?.bundleIdentifier { info["bundleId"] = id }
    info["name"] = (b?.localizedInfoDictionary?["CFBundleDisplayName"] ?? b?.infoDictionary?["CFBundleDisplayName"] ?? b?.infoDictionary?["CFBundleName"]) as? String ?? url.deletingPathExtension().lastPathComponent
    return info
  case "open":
    guard let path = req["path"] as? String, path.hasSuffix(".app") else { throw Fail(message: "Not an app.") }
    guard NSWorkspace.shared.open(URL(fileURLWithPath: path)) else { throw Fail(message: "The app did not open.") }
    return [:]
  case "activate":
    guard let pid = num(req["pid"]), let app = NSRunningApplication(processIdentifier: pid_t(pid)) else { throw Fail(message: "That app is not running.") }
    app.activate(options: [])
    return [:]
  case "move":
    let p = try point(req)
    try expect(req, at: p)
    move(p, flags(req))
    return [:]
  case "click":
    let p = try point(req)
    try expect(req, at: p)
    click(p, button: req["button"] as? String ?? "left", count: Int(num(req["count"]) ?? 1), flags(req))
    return [:]
  case "drag":
    let a = try point(req, "x", "y")
    let b = try point(req, "toX", "toY")
    try expect(req, at: a)
    drag(from: a, to: b, flags(req))
    return [:]
  case "scroll":
    let p = try point(req)
    try expect(req, at: p)
    scroll(p, dx: Int32(num(req["dx"]) ?? 0), dy: Int32(num(req["dy"]) ?? 0), flags(req))
    return [:]
  case "key":
    try expect(req, at: nil)
    guard let codes = req["keys"] as? [[String: Any]] else { throw Fail(message: "No keys.") }
    let times = max(1, min(100, Int(num(req["repeat"]) ?? 1)))
    for _ in 0..<times {
      for k in codes {
        guard let code = num(k["code"]) else { continue }
        let f = CGEventFlags(rawValue: UInt64(num(k["flags"]) ?? 0))
        // `char`: the key is a letter, digit or sign, so it is found on the
        // keyboard layout in use; `code` is where a US keyboard has it.
        var use = CGKeyCode(code)
        if let ch = k["char"] as? String, ch.count == 1, let found = layoutKeyCode(ch, cmd: f.contains(.maskCommand)) { use = found }
        key(use, f)
        pause(25)
      }
    }
    return [:]
  case "keycode":
    // Which key gives a character on a layout (the one in use, or one named
    // by its input source id). Presses nothing: the build's own check.
    guard let ch = req["char"] as? String, ch.count == 1 else { throw Fail(message: "No char.") }
    let layout = req["layout"] as? String
    if layout != nil && inputSource(layout) == nil { throw Fail(message: "ENOLAYOUT") }
    guard let code = layoutKeyCode(ch, cmd: req["holdCmd"] as? Bool ?? false, layout: layout) else { return [:] }
    return ["code": Int(code)]
  case "type":
    try expect(req, at: nil)
    guard let text = req["text"] as? String else { throw Fail(message: "No text.") }
    typeText(text)
    return [:]
  case "release":
    // After a stop: no button or key is left held down.
    let c = cursor()
    for t: CGEventType in [.leftMouseUp, .rightMouseUp] {
      post(CGEvent(mouseEventSource: source, mouseType: t, mouseCursorPosition: c, mouseButton: t == .rightMouseUp ? .right : .left))
    }
    for code: CGKeyCode in [55, 56, 58, 59] {
      post(CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: false))
    }
    return [:]
  default:
    throw Fail(message: "Unknown command " + cmd)
  }
}

// Requests are read on a thread of their own and run on the main thread,
// whose run loop keeps NSWorkspace's idea of the app in front current.
Thread.detachNewThread {
  while let line = readLine(strippingNewline: true) {
    guard let data = line.data(using: .utf8),
          let req = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
      // A line that can't be read (half an emoji in its text, say) still
      // gets its answer when its id can be made out: the app waits for one.
      if let m = line.range(of: "\"id\"\\s*:\\s*[0-9]+", options: .regularExpression),
         let id = Int(line[m].split(separator: ":")[1].trimmingCharacters(in: .whitespaces)) {
        DispatchQueue.main.sync { send(["id": id, "ok": false, "error": "The request could not be read."]) }
      }
      continue
    }
    let id = req["id"] ?? NSNull()
    DispatchQueue.main.sync {
      do {
        var res = try handle(req)
        res["id"] = id
        res["ok"] = true
        send(res)
      } catch let f as Fail {
        send(["id": id, "ok": false, "error": f.message])
      } catch {
        send(["id": id, "ok": false, "error": String(describing: error)])
      }
    }
  }
  // The app went away: so does the helper.
  exit(0)
}

// If the app dies without closing stdin, don't linger.
Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { _ in
  if getppid() != parentPid { exit(0) }
}
RunLoop.main.run()
