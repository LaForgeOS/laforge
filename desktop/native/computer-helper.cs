// La Forge's computer-control helper for Windows: the mouse and keyboard
// (SendInput), the app under a point or in front, and the field that has the
// keyboard (UI Automation), for desktop/computer-host.js. The Mac helper,
// computer-helper.swift, answers the same commands.
//
// It reads one JSON request per line on stdin, { id, cmd, ...args }, and
// answers each with one line, { id, ok: true, ...result } or { id, ok: false,
// error }. It exits when stdin closes, so it never outlives La Forge.
//
// Points are the screen's physical pixels (the process is per-monitor DPI
// aware); main.js converts from Electron's points. An action that carries
// expectPid is refused ("EMOVED:<name>") when the app that would get it is
// no longer the one it was approved for.
//
// Built by scripts/computer-helper.js with the C# compiler that comes with
// Windows (.NET Framework 4), so it is written to C# 5.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;
using Microsoft.Win32;

class Fail : Exception { public Fail(string m) : base(m) { } }

static class Program {
  static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
  static readonly int OwnPid = Process.GetCurrentProcess().Id;
  static int OwnIntegrity = -1;

  [STAThread]
  static int Main() {
    SetDpiAware();
    OwnIntegrity = IntegrityOf(OwnPid);
    // Unreadable: taken as a normal user's, so apps of the same level still count as the same.
    if (OwnIntegrity < 0) OwnIntegrity = MEDIUM_INTEGRITY;
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    output.AutoFlush = true;
    output.NewLine = "\n";
    string line;
    while ((line = input.ReadLine()) != null) {
      if (line.Trim().Length == 0) continue;
      object id = null;
      var res = new Dictionary<string, object>();
      try {
        var req = Json.Deserialize<Dictionary<string, object>>(line);
        req.TryGetValue("id", out id);
        foreach (var kv in Handle(req)) res[kv.Key] = kv.Value;
        res["ok"] = true;
      } catch (Exception e) {
        res.Clear();
        res["ok"] = false;
        res["error"] = e.Message;
      }
      res["id"] = id;
      output.WriteLine(Json.Serialize(res));
    }
    return 0;
  }

  /* ── Requests ─────────────────────────────────────────────────────── */

  static Dictionary<string, object> Handle(Dictionary<string, object> req) {
    string cmd = Str(req, "cmd");
    var none = new Dictionary<string, object>();
    switch (cmd) {
      case "info": {
        var r = new Dictionary<string, object>();
        // Windows asks for no permission to send input or see the screen.
        r["trusted"] = true;
        r["pid"] = OwnPid;
        r["elevated"] = OwnIntegrity >= HIGH_INTEGRITY;
        r["width"] = GetSystemMetrics(SM_CXSCREEN);
        r["height"] = GetSystemMetrics(SM_CYSCREEN);
        return r;
      }
      case "frontmost": {
        IntPtr w = GetForegroundWindow();
        if (w == IntPtr.Zero) return none;
        return AppInfo(RealPid(w));
      }
      case "appAt": {
        POINT p = Point(req, "x", "y");
        int pid = PidAt(p);
        return pid > 0 ? AppInfo(pid) : none;
      }
      case "cursor": {
        POINT c;
        GetCursorPos(out c);
        var r = new Dictionary<string, object>();
        r["x"] = c.X;
        r["y"] = c.Y;
        return r;
      }
      case "focus":
        return FocusInfo();
      case "resolve":
        return Resolve(Str(req, "name"));
      case "open":
        Open(Str(req, "path"));
        return none;
      case "activate": {
        IntPtr w = MainWindow((int)Num(req, "pid"));
        if (w == IntPtr.Zero) throw new Fail("That app has no window to bring forward.");
        Activate(w);
        return none;
      }
      case "move": {
        POINT p = Point(req, "x", "y");
        Expect(req, p, true);
        int[] mods = Modifiers(req);
        Press(mods, true);
        MoveTo(p);
        Press(mods, false);
        return none;
      }
      case "click": {
        POINT p = Point(req, "x", "y");
        Expect(req, p, true);
        int count = Math.Max(1, Math.Min(3, (int)NumOr(req, "count", 1)));
        Click(p, StrOr(req, "button", "left"), count, Modifiers(req));
        return none;
      }
      case "drag": {
        POINT a = Point(req, "x", "y");
        POINT b = Point(req, "toX", "toY");
        Expect(req, a, true);
        Drag(a, b, Modifiers(req));
        return none;
      }
      case "scroll": {
        POINT p = Point(req, "x", "y");
        Expect(req, p, true);
        Scroll(p, (int)NumOr(req, "dx", 0), (int)NumOr(req, "dy", 0), Modifiers(req));
        return none;
      }
      case "key": {
        Expect(req, new POINT(), false);
        object raw;
        var list = req.TryGetValue("keys", out raw) ? raw as System.Collections.IList : null;
        if (list == null) throw new Fail("No keys.");
        int times = Math.Max(1, Math.Min(100, (int)NumOr(req, "repeat", 1)));
        for (int t = 0; t < times; t++) {
          foreach (object o in list) {
            var k = o as Dictionary<string, object>;
            if (k == null) continue;
            Key((int)Num(k, "code"), FlagsToVks((long)NumOr(k, "flags", 0)));
            Thread.Sleep(25);
          }
        }
        return none;
      }
      case "type":
        Expect(req, new POINT(), false);
        TypeText(Str(req, "text"));
        return none;
      case "release":
        Release();
        return none;
      default:
        throw new Fail("Unknown command " + cmd);
    }
  }

  static object Get(Dictionary<string, object> r, string k) {
    object v;
    return r.TryGetValue(k, out v) ? v : null;
  }
  static string Str(Dictionary<string, object> r, string k) {
    var s = Get(r, k) as string;
    if (s == null) throw new Fail("Missing " + k + ".");
    return s;
  }
  static string StrOr(Dictionary<string, object> r, string k, string dflt) {
    var s = Get(r, k) as string;
    return s ?? dflt;
  }
  static double Num(Dictionary<string, object> r, string k) {
    object v = Get(r, k);
    if (v == null || v is string || v is bool) throw new Fail("Missing " + k + ".");
    return Convert.ToDouble(v, CultureInfo.InvariantCulture);
  }
  static double NumOr(Dictionary<string, object> r, string k, double dflt) {
    object v = Get(r, k);
    if (v == null || v is string || v is bool) return dflt;
    return Convert.ToDouble(v, CultureInfo.InvariantCulture);
  }
  static POINT Point(Dictionary<string, object> r, string kx, string ky) {
    var p = new POINT();
    p.X = (int)Math.Round(Num(r, kx));
    p.Y = (int)Math.Round(Num(r, ky));
    return p;
  }

  // The app that would get the input: the one under the point for the
  // mouse, the one in front for the keyboard.
  static void Expect(Dictionary<string, object> req, POINT p, bool atPoint) {
    object want = Get(req, "expectPid");
    if (want == null) return;
    int got;
    if (atPoint) got = PidAt(p);
    else {
      IntPtr w = GetForegroundWindow();
      got = w == IntPtr.Zero ? 0 : RealPid(w);
    }
    if (got <= 0 || got != (int)Convert.ToDouble(want, CultureInfo.InvariantCulture)) {
      string name = got > 0 ? NameOf(got, ExePath(got)) : "another app";
      throw new Fail("EMOVED:" + name);
    }
  }

  /* ── Apps and windows ─────────────────────────────────────────────── */

  // Store apps' windows belong to ApplicationFrameHost; the app is the
  // process of the window inside the frame.
  static int RealPid(IntPtr w) {
    uint pid;
    GetWindowThreadProcessId(w, out pid);
    string exe = ExePath((int)pid);
    if (exe == null || !Path.GetFileName(exe).Equals("ApplicationFrameHost.exe", StringComparison.OrdinalIgnoreCase)) return (int)pid;
    IntPtr root = GetAncestor(w, GA_ROOT);
    int inner = 0;
    EnumChildWindows(root, delegate (IntPtr c, IntPtr l) {
      uint cp;
      GetWindowThreadProcessId(c, out cp);
      if (cp != pid) { inner = (int)cp; return false; }
      return true;
    }, IntPtr.Zero);
    return inner > 0 ? inner : (int)pid;
  }

  static int PidAt(POINT p) {
    IntPtr w = WindowFromPoint(p);
    if (w == IntPtr.Zero) return 0;
    return RealPid(w);
  }

  static Dictionary<string, object> AppInfo(int pid) {
    var r = new Dictionary<string, object>();
    r["pid"] = pid;
    string exe = ExePath(pid);
    if (exe != null) {
      r["path"] = exe;
      // The exe's name stands in for a Mac bundle id.
      r["bundleId"] = Path.GetFileName(exe).ToLowerInvariant();
    }
    r["name"] = NameOf(pid, exe);
    // Windows keeps input from a process away from windows of a higher
    // integrity level (apps run as administrator, the UAC prompt).
    int level = IntegrityOf(pid);
    if (level < 0 || level > OwnIntegrity) r["elevated"] = true;
    return r;
  }

  static string NameOf(int pid, string exe) {
    if (exe != null) {
      try {
        var v = FileVersionInfo.GetVersionInfo(exe);
        if (!string.IsNullOrEmpty(v.FileDescription) && v.FileDescription.Trim().Length > 0) return v.FileDescription.Trim();
        if (!string.IsNullOrEmpty(v.ProductName)) return v.ProductName.Trim();
      } catch { }
      return Path.GetFileNameWithoutExtension(exe);
    }
    try { return Process.GetProcessById(pid).ProcessName; } catch { return "an app"; }
  }

  static string ExePath(int pid) {
    IntPtr h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (h == IntPtr.Zero) return null;
    try {
      var sb = new StringBuilder(1024);
      int size = sb.Capacity;
      return QueryFullProcessImageName(h, 0, sb, ref size) ? sb.ToString(0, size) : null;
    } finally { CloseHandle(h); }
  }

  // The process's mandatory integrity level (0x2000 medium, 0x3000 high),
  // or -1 when it can't be read.
  static int IntegrityOf(int pid) {
    IntPtr h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
    if (h == IntPtr.Zero) return -1;
    IntPtr token = IntPtr.Zero;
    IntPtr buf = IntPtr.Zero;
    try {
      if (!OpenProcessToken(h, TOKEN_QUERY, out token)) return -1;
      int len;
      GetTokenInformation(token, TokenIntegrityLevel, IntPtr.Zero, 0, out len);
      if (len <= 0) return -1;
      buf = Marshal.AllocHGlobal(len);
      if (!GetTokenInformation(token, TokenIntegrityLevel, buf, len, out len)) return -1;
      IntPtr sid = Marshal.ReadIntPtr(buf);
      int count = Marshal.ReadByte(GetSidSubAuthorityCount(sid));
      return Marshal.ReadInt32(GetSidSubAuthority(sid, (uint)(count - 1)));
    } catch { return -1; }
    finally {
      if (buf != IntPtr.Zero) Marshal.FreeHGlobal(buf);
      if (token != IntPtr.Zero) CloseHandle(token);
      CloseHandle(h);
    }
  }

  // The app's main window: a visible, titled top-level window it owns, or
  // the frame around it for a Store app.
  static IntPtr MainWindow(int pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate (IntPtr w, IntPtr l) {
      if (!IsWindowVisible(w) || GetWindow(w, GW_OWNER) != IntPtr.Zero || GetWindowTextLength(w) == 0) return true;
      if (RealPid(w) == pid) { found = w; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  static void Activate(IntPtr w) {
    if (IsIconic(w)) ShowWindow(w, SW_RESTORE);
    // Windows lets the process that sent the last input take the
    // foreground: a mouse move of nothing makes that this one.
    var nudge = new INPUT[1];
    nudge[0].type = INPUT_MOUSE;
    nudge[0].u.mi.dwFlags = MOUSEEVENTF_MOVE;
    SendInput(1, nudge, Marshal.SizeOf(typeof(INPUT)));
    if (SetForegroundWindow(w)) return;
    uint fgThread = GetWindowThreadProcessId(GetForegroundWindow(), IntPtr.Zero);
    uint me = GetCurrentThreadId();
    if (fgThread != 0 && fgThread != me) AttachThreadInput(me, fgThread, true);
    try {
      BringWindowToTop(w);
      SetForegroundWindow(w);
    } finally {
      if (fgThread != 0 && fgThread != me) AttachThreadInput(me, fgThread, false);
    }
  }

  /* ── Finding and opening apps ─────────────────────────────────────── */

  class Found { public string Name; public string Path; public bool Aumid; }

  // By name, as in the Start menu ("Notepad", "Paint"), an exe name
  // ("notepad.exe") or a path. Store apps open through shell:AppsFolder.
  static Dictionary<string, object> Resolve(string name) {
    name = name.Trim();
    if (name.Length == 0) throw new Fail("ENOAPP");
    Found f = null;
    if ((name.IndexOf('\\') >= 0 || name.IndexOf('/') >= 0) && File.Exists(name)) f = new Found { Name = Path.GetFileNameWithoutExtension(name), Path = name };
    List<Found> apps = null;
    if (f == null) {
      apps = AppsFolder();
      f = Pick(apps, name, true, false);
    }
    if (f == null) f = AppPaths(name);
    if (f == null) f = System32(name);
    if (f == null) f = Pick(apps, name, true, true);
    if (f == null) f = Pick(apps, name, false, false);
    if (f == null) f = Pick(apps, name, false, true);
    if (f == null) throw new Fail("ENOAPP");
    var r = new Dictionary<string, object>();
    r["name"] = f.Name;
    if (f.Aumid) r["path"] = "shell:AppsFolder\\" + f.Path;
    else {
      r["path"] = f.Path;
      if (f.Path.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) r["bundleId"] = Path.GetFileName(f.Path).ToLowerInvariant();
    }
    return r;
  }

  static Found Pick(List<Found> apps, string name, bool exact, bool aumid) {
    if (apps == null) return null;
    Found best = null;
    foreach (var a in apps) {
      if (a.Aumid != aumid) continue;
      bool ok = exact ? a.Name.Equals(name, StringComparison.OrdinalIgnoreCase)
                      : a.Name.StartsWith(name, StringComparison.OrdinalIgnoreCase);
      if (ok && (best == null || a.Name.Length < best.Name.Length)) best = a;
    }
    return best;
  }

  // Everything in the Start menu's All apps, desktop and Store apps alike.
  static List<Found> AppsFolder() {
    var list = new List<Found>();
    try {
      dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
      dynamic folder = shell.NameSpace("shell:AppsFolder");
      foreach (dynamic item in folder.Items()) {
        string n = item.Name;
        string p = item.Path;
        if (string.IsNullOrEmpty(n) || string.IsNullOrEmpty(p)) continue;
        string file = KnownPath(p);
        if (file != null && File.Exists(file) && file.EndsWith(".exe", StringComparison.OrdinalIgnoreCase)) list.Add(new Found { Name = n, Path = file });
        else if (p.IndexOf('!') > 0 && p.IndexOf('\\') < 0) list.Add(new Found { Name = n, Path = p, Aumid = true });
      }
    } catch { }
    return list;
  }

  // "{known folder GUID}\rest" as a real path.
  static string KnownPath(string p) {
    if (!p.StartsWith("{")) return p;
    int end = p.IndexOf('}');
    if (end < 0) return null;
    Guid id;
    if (!Guid.TryParse(p.Substring(0, end + 1), out id)) return null;
    IntPtr ptr;
    if (SHGetKnownFolderPath(ref id, 0, IntPtr.Zero, out ptr) != 0) return null;
    try { return Marshal.PtrToStringUni(ptr) + p.Substring(end + 1); }
    finally { Marshal.FreeCoTaskMem(ptr); }
  }

  static Found AppPaths(string name) {
    string exe = name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? name : name + ".exe";
    foreach (var hive in new[] { Registry.CurrentUser, Registry.LocalMachine }) {
      try {
        using (var k = hive.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\App Paths\" + exe)) {
          var v = k == null ? null : k.GetValue("") as string;
          if (v != null) {
            v = Environment.ExpandEnvironmentVariables(v.Trim('"'));
            if (File.Exists(v)) return new Found { Name = NameOf(0, v), Path = v };
          }
        }
      } catch { }
    }
    return null;
  }

  static Found System32(string name) {
    string exe = name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? name : name + ".exe";
    if (exe.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0) return null;
    foreach (var dir in new[] { Environment.SystemDirectory, Environment.GetFolderPath(Environment.SpecialFolder.Windows) }) {
      string file = Path.Combine(dir, exe);
      if (File.Exists(file)) return new Found { Name = NameOf(0, file), Path = file };
    }
    return null;
  }

  static void Open(string path) {
    if (path.StartsWith("shell:AppsFolder\\", StringComparison.OrdinalIgnoreCase)) {
      Process.Start(new ProcessStartInfo("explorer.exe", "\"" + path + "\"") { UseShellExecute = false });
      return;
    }
    if (!File.Exists(path) || !(path.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) || path.EndsWith(".lnk", StringComparison.OrdinalIgnoreCase))) throw new Fail("Not an app.");
    // Not from La Forge's folder: the app's own, as the Start menu would.
    var psi = new ProcessStartInfo(path) { UseShellExecute = true, WorkingDirectory = Path.GetDirectoryName(path) };
    Process.Start(psi);
  }

  /* ── The field with the keyboard ──────────────────────────────────── */

  // UI Automation, on a thread of its own with a time limit: an app that
  // has stopped answering must not hang the helper. When nothing is read
  // (no element has the keyboard, or reading it failed) that is an error,
  // not an empty answer: the app must not take it for a field that is safe
  // to type in.
  static Dictionary<string, object> FocusInfo() {
    var r = new Dictionary<string, object>();
    bool read = false;
    var t = new Thread(delegate () {
      try {
        AutomationElement e = AutomationElement.FocusedElement;
        if (e == null) return;
        var c = e.Current;
        lock (r) {
          r["secure"] = c.IsPassword;
          // Always a role once the element was read: the app takes an
          // answer with none as not knowing the field, and types nothing.
          r["role"] = c.ControlType != null ? c.ControlType.ProgrammaticName : "ControlType.Custom";
          if (!string.IsNullOrEmpty(c.Name)) r["title"] = c.Name;
          if (!string.IsNullOrEmpty(c.AutomationId)) r["identifier"] = c.AutomationId;
          if (!string.IsNullOrEmpty(c.HelpText)) r["help"] = c.HelpText;
          if (!string.IsNullOrEmpty(c.ItemStatus)) r["description"] = c.ItemStatus;
          if (!string.IsNullOrEmpty(c.LocalizedControlType)) r["label"] = c.LocalizedControlType;
          read = true;
        }
      } catch { }
    });
    t.IsBackground = true;
    t.SetApartmentState(ApartmentState.MTA);
    t.Start();
    if (!t.Join(2000)) throw new Fail("The app in front did not say which field has the keyboard.");
    lock (r) {
      if (!read) throw new Fail("The app in front did not say which field has the keyboard.");
      return new Dictionary<string, object>(r);
    }
  }

  /* ── Input ────────────────────────────────────────────────────────── */

  static void Send(List<INPUT> inputs) {
    if (inputs.Count == 0) return;
    var arr = inputs.ToArray();
    if (SendInput((uint)arr.Length, arr, Marshal.SizeOf(typeof(INPUT))) != arr.Length) {
      throw new Fail("Windows did not take the input. The app may be running as administrator, or a User Account Control prompt may be open.");
    }
  }

  static INPUT Mouse(uint flags, int dx, int dy, int data) {
    var i = new INPUT();
    i.type = INPUT_MOUSE;
    i.u.mi.dx = dx;
    i.u.mi.dy = dy;
    i.u.mi.mouseData = unchecked((uint)data);
    i.u.mi.dwFlags = flags;
    return i;
  }

  static INPUT KeyInput(int vk, bool down) {
    var i = new INPUT();
    i.type = INPUT_KEYBOARD;
    i.u.ki.wVk = (ushort)vk;
    i.u.ki.wScan = (ushort)MapVirtualKey((uint)vk, 0);
    i.u.ki.dwFlags = (down ? 0u : KEYEVENTF_KEYUP) | (Extended(vk) ? KEYEVENTF_EXTENDEDKEY : 0u);
    return i;
  }

  static bool Extended(int vk) {
    return (vk >= 0x21 && vk <= 0x28) || vk == 0x2D || vk == 0x2E || vk == 0x5B || vk == 0x5C || vk == 0x6F || vk == 0x90 || vk == 0xA3 || vk == 0xA5;
  }

  static void MoveTo(POINT p) {
    int vx = GetSystemMetrics(SM_XVIRTUALSCREEN), vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
    int vw = Math.Max(2, GetSystemMetrics(SM_CXVIRTUALSCREEN)), vh = Math.Max(2, GetSystemMetrics(SM_CYVIRTUALSCREEN));
    int nx = (int)Math.Round((p.X - vx) * 65535.0 / (vw - 1));
    int ny = (int)Math.Round((p.Y - vy) * 65535.0 / (vh - 1));
    Send(new List<INPUT> { Mouse(MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK, nx, ny, 0) });
    // Exactly there: the scaled move can be a pixel off.
    SetCursorPos(p.X, p.Y);
  }

  // With the buttons swapped in Settings, Windows takes "left" as the
  // physical button: swap back, so left is always the primary button.
  static uint[] Buttons(string button) {
    bool swapped = GetSystemMetrics(SM_SWAPBUTTON) != 0;
    if (button == "right") return swapped ? new[] { MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP } : new[] { MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP };
    if (button == "middle") return new[] { MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP };
    return swapped ? new[] { MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP } : new[] { MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP };
  }

  static void Click(POINT p, string button, int count, int[] mods) {
    uint[] b = Buttons(button);
    MoveTo(p);
    Thread.Sleep(15);
    Press(mods, true);
    try {
      for (int n = 0; n < count; n++) {
        Send(new List<INPUT> { Mouse(b[0], 0, 0, 0) });
        Thread.Sleep(10);
        Send(new List<INPUT> { Mouse(b[1], 0, 0, 0) });
        if (n + 1 < count) Thread.Sleep(40);
      }
    } finally { Press(mods, false); }
  }

  static void Drag(POINT a, POINT b, int[] mods) {
    uint[] btn = Buttons("left");
    MoveTo(a);
    Thread.Sleep(30);
    Press(mods, true);
    try {
      Send(new List<INPUT> { Mouse(btn[0], 0, 0, 0) });
      Thread.Sleep(60);
      const int steps = 20;
      for (int i = 1; i <= steps; i++) {
        var q = new POINT();
        q.X = a.X + (b.X - a.X) * i / steps;
        q.Y = a.Y + (b.Y - a.Y) * i / steps;
        MoveTo(q);
        Thread.Sleep(12);
      }
      Thread.Sleep(60);
      Send(new List<INPUT> { Mouse(btn[1], 0, 0, 0) });
    } finally { Press(mods, false); }
  }

  // dy > 0 scrolls up and dx > 0 left, in wheel clicks, as on the Mac.
  static void Scroll(POINT p, int dx, int dy, int[] mods) {
    MoveTo(p);
    Thread.Sleep(15);
    Press(mods, true);
    try {
      for (int i = 0; i < Math.Abs(dy); i++) { Send(new List<INPUT> { Mouse(MOUSEEVENTF_WHEEL, 0, 0, Math.Sign(dy) * WHEEL_DELTA) }); Thread.Sleep(15); }
      for (int i = 0; i < Math.Abs(dx); i++) { Send(new List<INPUT> { Mouse(MOUSEEVENTF_HWHEEL, 0, 0, -Math.Sign(dx) * WHEEL_DELTA) }); Thread.Sleep(15); }
    } finally { Press(mods, false); }
  }

  // computer-host.js's modifier flags (the Mac's CGEventFlags values).
  static int[] FlagsToVks(long flags) {
    var vks = new List<int>();
    if ((flags & 0x40000) != 0) vks.Add(VK_CONTROL);
    if ((flags & 0x80000) != 0) vks.Add(VK_MENU);
    if ((flags & 0x20000) != 0) vks.Add(VK_SHIFT);
    if ((flags & 0x100000) != 0) vks.Add(VK_LWIN);
    return vks.ToArray();
  }

  static int[] Modifiers(Dictionary<string, object> req) {
    return FlagsToVks((long)NumOr(req, "flags", 0));
  }

  static void Press(int[] vks, bool down) {
    var list = new List<INPUT>();
    if (down) foreach (int vk in vks) list.Add(KeyInput(vk, true));
    else for (int i = vks.Length - 1; i >= 0; i--) list.Add(KeyInput(vks[i], false));
    Send(list);
  }

  static void Key(int vk, int[] mods) {
    var list = new List<INPUT>();
    foreach (int m in mods) list.Add(KeyInput(m, true));
    list.Add(KeyInput(vk, true));
    list.Add(KeyInput(vk, false));
    for (int i = mods.Length - 1; i >= 0; i--) list.Add(KeyInput(mods[i], false));
    Send(list);
  }

  // As characters, whatever the keyboard layout; new lines and tabs as
  // the Enter and Tab keys.
  static void TypeText(string text) {
    var list = new List<INPUT>();
    Action flush = delegate () { Send(list); list.Clear(); Thread.Sleep(8); };
    for (int i = 0; i < text.Length; i++) {
      char ch = text[i];
      if (ch == '\r') continue;
      if (ch == '\n' || ch == '\t') {
        int vk = ch == '\n' ? VK_RETURN : VK_TAB;
        list.Add(KeyInput(vk, true));
        list.Add(KeyInput(vk, false));
      } else {
        var dn = new INPUT();
        dn.type = INPUT_KEYBOARD;
        dn.u.ki.wScan = ch;
        dn.u.ki.dwFlags = KEYEVENTF_UNICODE;
        var up = dn;
        up.u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
        list.Add(dn);
        list.Add(up);
      }
      if (list.Count >= 32) flush();
    }
    if (list.Count > 0) flush();
  }

  // After a stop: no button or key is left held down.
  static void Release() {
    var list = new List<INPUT>();
    if ((GetAsyncKeyState(VK_LBUTTON) & 0x8000) != 0) list.Add(Mouse(GetSystemMetrics(SM_SWAPBUTTON) != 0 ? MOUSEEVENTF_RIGHTUP : MOUSEEVENTF_LEFTUP, 0, 0, 0));
    if ((GetAsyncKeyState(VK_RBUTTON) & 0x8000) != 0) list.Add(Mouse(GetSystemMetrics(SM_SWAPBUTTON) != 0 ? MOUSEEVENTF_LEFTUP : MOUSEEVENTF_RIGHTUP, 0, 0, 0));
    if ((GetAsyncKeyState(VK_MBUTTON) & 0x8000) != 0) list.Add(Mouse(MOUSEEVENTF_MIDDLEUP, 0, 0, 0));
    foreach (int vk in new[] { VK_SHIFT, VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN }) {
      if ((GetAsyncKeyState(vk) & 0x8000) != 0) list.Add(KeyInput(vk, false));
    }
    try { Send(list); } catch { }
  }

  static void SetDpiAware() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch { }
    try { SetProcessDPIAware(); } catch { }
  }

  /* ── Win32 ────────────────────────────────────────────────────────── */

  [StructLayout(LayoutKind.Sequential)] struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public InputUnion u; }
  [StructLayout(LayoutKind.Explicit)] struct InputUnion {
    [FieldOffset(0)] public MOUSEINPUT mi;
    [FieldOffset(0)] public KEYBDINPUT ki;
  }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }

  delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);

  const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
  const uint MOUSEEVENTF_MOVE = 0x0001, MOUSEEVENTF_LEFTDOWN = 0x0002, MOUSEEVENTF_LEFTUP = 0x0004,
    MOUSEEVENTF_RIGHTDOWN = 0x0008, MOUSEEVENTF_RIGHTUP = 0x0010, MOUSEEVENTF_MIDDLEDOWN = 0x0020, MOUSEEVENTF_MIDDLEUP = 0x0040,
    MOUSEEVENTF_WHEEL = 0x0800, MOUSEEVENTF_HWHEEL = 0x1000, MOUSEEVENTF_VIRTUALDESK = 0x4000, MOUSEEVENTF_ABSOLUTE = 0x8000;
  const uint KEYEVENTF_EXTENDEDKEY = 0x0001, KEYEVENTF_KEYUP = 0x0002, KEYEVENTF_UNICODE = 0x0004;
  const int WHEEL_DELTA = 120;
  const int VK_LBUTTON = 0x01, VK_RBUTTON = 0x02, VK_MBUTTON = 0x04, VK_TAB = 0x09, VK_RETURN = 0x0D, VK_SHIFT = 0x10, VK_CONTROL = 0x11,
    VK_MENU = 0x12, VK_LWIN = 0x5B, VK_RWIN = 0x5C;
  const int SM_CXSCREEN = 0, SM_CYSCREEN = 1, SM_SWAPBUTTON = 23, SM_XVIRTUALSCREEN = 76, SM_YVIRTUALSCREEN = 77,
    SM_CXVIRTUALSCREEN = 78, SM_CYVIRTUALSCREEN = 79;
  const uint GA_ROOT = 2, GW_OWNER = 4;
  const int SW_RESTORE = 9;
  const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000, TOKEN_QUERY = 0x0008;
  const int TokenIntegrityLevel = 25;
  const int MEDIUM_INTEGRITY = 0x2000, HIGH_INTEGRITY = 0x3000;

  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
  [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint mapType);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr w);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr w);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr w, int cmd);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern int GetWindowTextLength(IntPtr w);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr w, uint cmd);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr w, uint flags);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, IntPtr pid);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc proc, IntPtr l);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint a, uint b, bool attach);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageName(IntPtr h, int flags, StringBuilder name, ref int size);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr h, uint access, out IntPtr token);
  [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr token, int cls, IntPtr info, int len, out int retLen);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthorityCount(IntPtr sid);
  [DllImport("advapi32.dll")] static extern IntPtr GetSidSubAuthority(IntPtr sid, uint index);
  [DllImport("shell32.dll")] static extern int SHGetKnownFolderPath(ref Guid id, uint flags, IntPtr token, out IntPtr path);
}
