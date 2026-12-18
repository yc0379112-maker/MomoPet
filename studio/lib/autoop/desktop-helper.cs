using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

class DesktopHelper
{
    delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")] static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr hWnd, StringBuilder sb, int max);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hWnd, int cmd);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool attach);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint dx, uint dy, int data, UIntPtr extra);
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] static extern void SwitchToThisWindow(IntPtr hWnd, bool altTab);

    [StructLayout(LayoutKind.Sequential)] struct RECT { public int Left, Top, Right, Bottom; }
    const uint MOUSEEVENTF_LEFTDOWN = 0x0002, MOUSEEVENTF_LEFTUP = 0x0004, MOUSEEVENTF_WHEEL = 0x0800;
    const uint KEYEVENTF_KEYUP = 0x0002;

    static readonly string[] BROWSER_PROCS = new string[] {
        "msedge", "chrome", "firefox", "360se", "360chrome", "360chromex", "qqbrowser", "sogouexplorer",
        "brave", "opera", "vivaldi", "maxthon", "iexplore", "ucbrowser", "2345explorer", "liebao", "quark", "huaweiBrowser"
    };

    [STAThread]
    static int Main(string[] args)
    {
        try { SetProcessDPIAware(); } catch {}
        Console.OutputEncoding = new UTF8Encoding(false);
        if (args.Length == 0) { Console.WriteLine("{\"ok\":false,\"error\":\"no command\"}"); return 1; }
        try
        {
            switch (args[0])
            {
                case "list": return CmdList();
                case "rect": return CmdRect(args);
                case "activate": return CmdActivate(args);
                case "shot": return CmdShot(args);
                case "click": return CmdClick(args);
                case "type": return CmdType(args);
                case "key": return CmdKey(args);
                case "scroll": return CmdScroll(args);
                case "filedialog": return CmdFileDialog(args);
                case "openurl": return CmdOpenUrl(args);
                default: Console.WriteLine("{\"ok\":false,\"error\":\"unknown command\"}"); return 1;
            }
        }
        catch (Exception e)
        {
            Console.WriteLine("{\"ok\":false,\"error\":" + JsonStr(e.Message) + "}");
            return 1;
        }
    }

    static string JsonStr(string s)
    {
        if (s == null) s = "";
        var sb = new StringBuilder("\"");
        foreach (char c in s)
        {
            if (c == '"') sb.Append("\\\"");
            else if (c == '\\') sb.Append("\\\\");
            else if (c == '\n') sb.Append("\\n");
            else if (c == '\r') sb.Append("\\r");
            else if (c == '\t') sb.Append("\\t");
            else if (c < 32) sb.Append(" ");
            else sb.Append(c);
        }
        sb.Append("\"");
        return sb.ToString();
    }

    static long ParseHwnd(string s)
    {
        return (long)Convert.ToUInt64(s, 10);
    }

    static string ProcName(uint pid)
    {
        try { return Process.GetProcessById((int)pid).ProcessName; } catch { return ""; }
    }

    static bool IsBrowserProc(string p)
    {
        if (string.IsNullOrEmpty(p)) return false;
        string lp = p.ToLowerInvariant();
        foreach (string b in BROWSER_PROCS) if (lp == b.ToLowerInvariant() || lp.StartsWith(b.ToLowerInvariant())) return true;
        return false;
    }

    static int CmdList()
    {
        var items = new List<string>();
        EnumWindows((h, l) =>
        {
            try
            {
                if (!IsWindowVisible(h)) return true;
                var sb = new StringBuilder(512);
                GetWindowText(h, sb, 512);
                string title = sb.ToString().Trim();
                if (title.Length == 0) return true;
                RECT r;
                if (!GetWindowRect(h, out r)) return true;
                int w = r.Right - r.Left, ht = r.Bottom - r.Top;
                if (w < 280 || ht < 180) return true;
                uint pid; GetWindowThreadProcessId(h, out pid);
                string proc = ProcName(pid);
                if (proc == "powershell" || proc == "desktop-helper" || proc == "node") return true;
                var cs2 = new StringBuilder(128);
                GetClassName(h, cs2, 128);
                bool isBrowser = IsBrowserProc(proc);
                if (title.Length > 140) title = title.Substring(0, 140);
                items.Add("{\"hwnd\":" + h.ToInt64() + ",\"pid\":" + pid + ",\"proc\":" + JsonStr(proc) + ",\"cls\":" + JsonStr(cs2.ToString()) + ",\"title\":" + JsonStr(title) + ",\"x\":" + r.Left + ",\"y\":" + r.Top + ",\"w\":" + w + ",\"h\":" + ht + ",\"browser\":" + (isBrowser ? "true" : "false") + "}");
            }
            catch {}
            return true;
        }, IntPtr.Zero);
        Console.WriteLine("{\"ok\":true,\"windows\":[" + string.Join(",", items.ToArray()) + "]}");
        return 0;
    }

    static int CmdRect(string[] args)
    {
        IntPtr h = new IntPtr(ParseHwnd(args[1]));
        RECT r;
        if (!GetWindowRect(h, out r)) { Console.WriteLine("{\"ok\":false,\"error\":\"no rect\"}"); return 1; }
        Console.WriteLine("{\"ok\":true,\"x\":" + r.Left + ",\"y\":" + r.Top + ",\"w\":" + (r.Right - r.Left) + ",\"h\":" + (r.Bottom - r.Top) + "}");
        return 0;
    }

    static bool WaitForeground(IntPtr h, int loops)
    {
        for (int i = 0; i < loops; i++) { Thread.Sleep(60); if (GetForegroundWindow() == h) return true; }
        return GetForegroundWindow() == h;
    }

    static bool ActivateWindow(IntPtr h)
    {
        try
        {
            if (IsIconic(h)) ShowWindow(h, 9);
            ShowWindow(h, 5);
            if (GetForegroundWindow() == h) return true;
            uint pid;
            uint fgThread = GetWindowThreadProcessId(GetForegroundWindow(), out pid);
            uint cur = GetCurrentThreadId();
            AttachThreadInput(cur, fgThread, true);
            keybd_event(0x12, 0, 0, UIntPtr.Zero);
            keybd_event(0x12, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            IntPtr HWND_TOPMOST = new IntPtr(-1), HWND_NOTOPMOST = new IntPtr(-2);
            uint SWP = 0x0001 | 0x0002 | 0x0040;
            SetWindowPos(h, HWND_TOPMOST, 0, 0, 0, 0, SWP);
            SetWindowPos(h, HWND_NOTOPMOST, 0, 0, 0, 0, SWP);
            BringWindowToTop(h);
            SetForegroundWindow(h);
            SwitchToThisWindow(h, true);
            AttachThreadInput(cur, fgThread, false);
            if (WaitForeground(h, 12)) return true;
            ShowWindow(h, 6);
            Thread.Sleep(160);
            ShowWindow(h, 9);
            Thread.Sleep(280);
            if (WaitForeground(h, 10)) return true;
            RECT r;
            if (GetWindowRect(h, out r))
            {
                SetCursorPos((r.Left + r.Right) / 2, r.Top + 18);
                Thread.Sleep(60);
                mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
                Thread.Sleep(40);
                mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
                if (WaitForeground(h, 10)) return true;
            }
            return GetForegroundWindow() == h;
        }
        catch { return false; }
    }

    static int CmdActivate(string[] args)
    {
        IntPtr h = new IntPtr(ParseHwnd(args[1]));
        bool ok = ActivateWindow(h);
        Console.WriteLine("{\"ok\":" + (ok ? "true" : "false") + ",\"active\":" + (ok ? "true" : "false") + "}");
        return 0;
    }

    static int CmdShot(string[] args)
    {
        IntPtr h = new IntPtr(ParseHwnd(args[1]));
        string path = args[2];
        RECT r;
        if (!GetWindowRect(h, out r)) { Console.WriteLine("{\"ok\":false,\"error\":\"no rect\"}"); return 1; }
        int w = r.Right - r.Left, ht = r.Bottom - r.Top;
        if (w < 50 || ht < 50) { Console.WriteLine("{\"ok\":false,\"error\":\"window too small\"}"); return 1; }
        using (Bitmap bmp = new Bitmap(w, ht, PixelFormat.Format24bppRgb))
        {
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.CopyFromScreen(r.Left, r.Top, 0, 0, new Size(w, ht), CopyPixelOperation.SourceCopy);
            }
            bmp.Save(path, ImageFormat.Png);
        }
        Console.WriteLine("{\"ok\":true,\"x\":" + r.Left + ",\"y\":" + r.Top + ",\"w\":" + w + ",\"h\":" + ht + "}");
        return 0;
    }

    static int CmdClick(string[] args)
    {
        int x = int.Parse(args[1]), y = int.Parse(args[2]);
        SetCursorPos(x, y);
        Thread.Sleep(45);
        mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
        Thread.Sleep(45);
        mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
        Thread.Sleep(60);
        Console.WriteLine("{\"ok\":true}");
        return 0;
    }

    static void Tap(byte vk) { keybd_event(vk, 0, 0, UIntPtr.Zero); Thread.Sleep(25); keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero); Thread.Sleep(25); }
    static void Combo(byte mod, byte vk) { keybd_event(mod, 0, 0, UIntPtr.Zero); Thread.Sleep(30); Tap(vk); keybd_event(mod, 0, KEYEVENTF_KEYUP, UIntPtr.Zero); Thread.Sleep(30); }

    static int CmdType(string[] args)
    {
        string text = args[1];
        Clipboard.SetText(text);
        Thread.Sleep(90);
        Combo(0x11, 0x41); // Ctrl+A
        Thread.Sleep(60);
        Combo(0x11, 0x56); // Ctrl+V
        Thread.Sleep(160);
        Console.WriteLine("{\"ok\":true}");
        return 0;
    }

    static byte VkOf(string t)
    {
        switch (t.ToLowerInvariant())
        {
            case "enter": case "return": return 0x0D;
            case "tab": return 0x09;
            case "esc": case "escape": return 0x1B;
            case "space": return 0x20;
            case "backspace": return 0x08;
            case "delete": case "del": return 0x2E;
            case "down": return 0x28;
            case "up": return 0x26;
            case "left": return 0x25;
            case "right": return 0x27;
            case "pagedown": case "pgdn": return 0x22;
            case "pageup": case "pgup": return 0x21;
            case "home": return 0x24;
            case "end": return 0x23;
            case "ctrl": case "control": return 0x11;
            case "shift": return 0x10;
            case "alt": return 0x12;
            case "a": return 0x41;
            case "c": return 0x43;
            case "v": return 0x56;
            case "x": return 0x58;
            case "z": return 0x5A;
            case "l": return 0x4C;
            case "t": return 0x54;
            case "w": return 0x57;
            case "f4": return 0x73;
            default: return 0;
        }
    }

    static int CmdKey(string[] args)
    {
        string spec = args[1];
        string[] parts = spec.Split('+');
        var mods = new List<byte>();
        byte baseVk = 0;
        foreach (string raw in parts)
        {
            string p = raw.Trim();
            if (p.Length == 0) continue;
            byte vk = VkOf(p);
            if (vk == 0) { Console.WriteLine("{\"ok\":false,\"error\":\"unknown key: " + p + "\"}"); return 1; }
            if (p.ToLowerInvariant() == "ctrl" || p.ToLowerInvariant() == "control" || p.ToLowerInvariant() == "shift" || p.ToLowerInvariant() == "alt") mods.Add(vk);
            else baseVk = vk;
        }
        if (baseVk != 0)
        {
            foreach (byte m in mods) { keybd_event(m, 0, 0, UIntPtr.Zero); Thread.Sleep(25); }
            Tap(baseVk);
            for (int i = mods.Count - 1; i >= 0; i--) { keybd_event(mods[i], 0, KEYEVENTF_KEYUP, UIntPtr.Zero); Thread.Sleep(25); }
        }
        Console.WriteLine("{\"ok\":true}");
        return 0;
    }

    static int CmdScroll(string[] args)
    {
        int x = int.Parse(args[1]), y = int.Parse(args[2]), delta = int.Parse(args[3]);
        SetCursorPos(x, y);
        Thread.Sleep(60);
        int notches = Math.Max(1, Math.Abs(delta) / 120);
        int sign = delta < 0 ? -1 : 1;
        for (int i = 0; i < notches; i++) { mouse_event(MOUSEEVENTF_WHEEL, 0, 0, 120 * sign, UIntPtr.Zero); Thread.Sleep(45); }
        Console.WriteLine("{\"ok\":true}");
        return 0;
    }

    static IntPtr FindFileDialog()
    {
        IntPtr found = IntPtr.Zero;
        EnumWindows((h, l) =>
        {
            try
            {
                if (!IsWindowVisible(h)) return true;
                var cs = new StringBuilder(128);
                GetClassName(h, cs, 128);
                if (cs.ToString() == "#32770")
                {
                    var ts = new StringBuilder(256);
                    GetWindowText(h, ts, 256);
                    found = h;
                    return false;
                }
            }
            catch {}
            return true;
        }, IntPtr.Zero);
        return found;
    }

    static int CmdFileDialog(string[] args)
    {
        string path = args[1];
        IntPtr dlg = FindFileDialog();
        if (dlg == IntPtr.Zero) { Console.WriteLine("{\"ok\":false,\"error\":\"no file dialog found\"}"); return 1; }
        ActivateWindow(dlg);
        Thread.Sleep(350);
        Clipboard.SetText(path);
        Thread.Sleep(80);
        Combo(0x11, 0x41);
        Thread.Sleep(60);
        Combo(0x11, 0x56);
        Thread.Sleep(300);
        Tap(0x0D);
        Thread.Sleep(500);
        Console.WriteLine("{\"ok\":true}");
        return 0;
    }

    static int CmdOpenUrl(string[] args)
    {
        IntPtr h = new IntPtr(ParseHwnd(args[1]));
        string url = args[2];
        ActivateWindow(h);
        Thread.Sleep(200);
        Combo(0x11, 0x4C);
        Thread.Sleep(260);
        Clipboard.SetText(url);
        Thread.Sleep(80);
        Combo(0x11, 0x56);
        Thread.Sleep(180);
        Tap(0x0D);
        Thread.Sleep(900);
        Console.WriteLine("{\"ok\":true}");
        return 0;
    }
}
