using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Management;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace MomoPetApp
{
    // 使用者本人的阿里云访问密钥：首次设置时填写一次，随后用 DPAPI 加密保存在本机，
    // 既不写进 exe，也不落到明文文件，更不会上传到任何服务器。
    public sealed class AliyunCredentials
    {
        public string Id { get; set; }
        public string Secret { get; set; }
    }

    public sealed class MomoBackendNotConfiguredException : Exception
    {
        public MomoBackendNotConfiguredException() : base("还没有填写阿里云访问密钥") { }
    }

    // 本地账号服务：Node 后端随 exe 携带，首次运行释放到本机，用使用者自己的密钥
    // 直连表格存储与 OSS。桌宠与所有模块都通过这里拿到的本机地址访问，不再依赖云端函数计算。
    static class MomoBackend
    {
        const int PortSeed = 8899;
        const int PortTries = 20;
        const string BootFileName = "momo-boot.cjs";
        const string CredentialFileName = "aliyun-credentials.dat";
        const string RuntimeFileName = "momo-backend.json";

        // 记下当前这个本机服务是用哪一份 momo-server.cjs 起来的。
        // 只看端口通不通会出错：换了新后端代码，旧进程还占着端口，新代码就永远加载不到。
        sealed class BackendRuntime
        {
            public string Url { get; set; }
            public int Pid { get; set; }
            public string Stamp { get; set; }
            public long Started { get; set; }
        }

        // 账号服务地址发生变化时（首次启动、更新后重启、换了端口）通知订阅方。
        // 工作台据此刷新自己的连接文件，不必重启就能连上新地址。
        public static event Action<string> AddressChanged;

        // 一只正在运行的账号服务：pid 与它被安排的端口。端口取自启动命令行的最后一个数字。
        sealed class BackendProcess
        {
            public int Pid;
            public int Port;
        }

        static readonly object gate = new object();
        static readonly byte[] credentialEntropy = Encoding.UTF8.GetBytes("MomoPet.Aliyun.Credentials.v1");
        static Process process;
        static string baseUrl;

        public static string BaseUrl { get { return baseUrl == null ? String.Empty : baseUrl; } }

        public static bool IsRunning
        {
            get { try { return process != null && !process.HasExited; } catch { return false; } }
        }

        public static bool IsConfigured { get { return LoadCredentials() != null; } }

        static string CredentialPath() { return Path.Combine(MomoPaths.DataDir(), CredentialFileName); }

        public static AliyunCredentials LoadCredentials()
        {
            try
            {
                string path = CredentialPath();
                if (!File.Exists(path)) return null;
                byte[] raw = ProtectedData.Unprotect(File.ReadAllBytes(path), credentialEntropy, DataProtectionScope.CurrentUser);
                try
                {
                    AliyunCredentials data = new JavaScriptSerializer().Deserialize<AliyunCredentials>(Encoding.UTF8.GetString(raw));
                    if (data == null || String.IsNullOrWhiteSpace(data.Id) || String.IsNullOrWhiteSpace(data.Secret)) return null;
                    return data;
                }
                finally { Array.Clear(raw, 0, raw.Length); }
            }
            catch { return null; }
        }

        public static void SaveCredentials(string id, string secret)
        {
            string keyId = (id == null ? String.Empty : id).Trim();
            string keySecret = (secret == null ? String.Empty : secret).Trim();
            if (keyId.Length == 0 || keySecret.Length == 0) throw new ArgumentException("AccessKey ID 和 AccessKey Secret 都要填写完整。");
            Directory.CreateDirectory(MomoPaths.DataDir());
            byte[] raw = Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(new AliyunCredentials { Id = keyId, Secret = keySecret }));
            try { MomoStorage.WriteBytesAtomic(CredentialPath(), ProtectedData.Protect(raw, credentialEntropy, DataProtectionScope.CurrentUser)); }
            finally { Array.Clear(raw, 0, raw.Length); }
        }

        // 密钥在阿里云被删除或轮换后就地清掉本机存档，下次进入登录页会重新询问。
        public static void ClearCredentials()
        {
            try { foreach (string path in new[] { CredentialPath(), CredentialPath() + ".bak" }) if (File.Exists(path)) File.Delete(path); } catch { }
        }

        // 已经在跑就直接复用同一个地址；否则释放后端、挑空闲端口、拉起进程，并等健康检查通过。
        public static string EnsureStarted(string root)
        {
            return EnsureStarted(root, 0);
        }

        // timeoutMs > 0 时给整次启动等待设总时限（等锁、换旧进程、健康检查都算在内），超时抛 TimeoutException；
        // timeoutMs <= 0 保持原有行为：端口循环逐个尝试，不设总时限。
        public static string EnsureStarted(string root, int timeoutMs)
        {
            AliyunCredentials credentials = LoadCredentials();
            if (credentials == null) throw new MomoBackendNotConfiguredException();

            string previous = baseUrl;
            string url = EnsureStartedCore(root, credentials, timeoutMs);
            Action<string> handler = AddressChanged;
            if (handler != null && !String.Equals(previous, url, StringComparison.OrdinalIgnoreCase)) handler(url);
            return url;
        }

        static string EnsureStartedCore(string root, AliyunCredentials credentials, int timeoutMs)
        {
            if (timeoutMs <= 0)
            {
                lock (gate) { return EnsureStartedLocked(root, credentials, null, 0); }
            }
            // 等锁和后续步骤共用同一块计时表：先开表再按总时限等锁，进入后沿用同一块表算剩余时间。
            var clock = Stopwatch.StartNew();
            if (!Monitor.TryEnter(gate, timeoutMs)) throw new TimeoutException("等待本机账号服务启动超时");
            try { return EnsureStartedLocked(root, credentials, clock, timeoutMs); }
            finally { Monitor.Exit(gate); }
        }

        // clock == null 表示不设总时限（保持原行为）；否则用 Stopwatch 算剩余时间（不受系统运行天数与 32 位计时回绕影响）。
        static string EnsureStartedLocked(string root, AliyunCredentials credentials, Stopwatch clock, int timeoutMs)
        {
            if (!EmbeddedRuntime.IsReady) EmbeddedRuntime.Initialize(MomoPaths.DataDir());
            string bundle = EmbeddedRuntime.EnsureMomoBackend();
            string stamp = BundleStamp(bundle);
            string boot = Path.Combine(Path.GetDirectoryName(bundle), BootFileName);
            WriteBootScript(boot);

            // 地址通、而且加载的确实是这份后端代码，才复用；否则把旧进程换掉重来。
            BackendRuntime runtime = ReadRuntime();
            if (!String.IsNullOrEmpty(baseUrl) && Healthy(baseUrl) && RuntimeMatches(runtime, baseUrl, stamp)) return baseUrl;
            baseUrl = null;
            if (runtime != null && runtime.Stamp != stamp)
            {
                KillRecorded(runtime, RemainingWait(clock, timeoutMs, 3000));
                ClearRuntime();
                runtime = null;
            }

            string lastError = null;
            for (int attempt = 0; attempt < PortTries; attempt++)
            {
                if (DeadlinePassed(clock, timeoutMs)) break;
                int port = PortSeed + attempt;
                string url = "http://127.0.0.1:" + port;
                Dictionary<string, object> info;
                if (TryGetJson(url + "/api/health", out info))
                {
                    string runningStamp = Value(info, "bundle");
                    int runningPid = Number(Value(info, "pid"));
                    // 端口上的服务加载的就是这份代码：直接复用（记录文件丢了也顺手补上），其余遗留进程清掉。
                    // 以前这里只认记录文件，文件一丢就把自己的服务当成「旧版」绕开，于是越起越多。
                    if (String.Equals(runningStamp, stamp, StringComparison.Ordinal))
                    {
                        baseUrl = url;
                        WriteRuntime(url, runningPid, stamp);
                        KillOtherBackends(runningPid, RemainingWait(clock, timeoutMs, 3000));
                        return url;
                    }
                    // 旧代码的服务占着端口：结束它、等端口让出来，然后在同一个端口上起新的。
                    // 以前是「杀不掉就换端口」，一次更新就漂到 8900、8901，工作台还拿着旧地址。
                    StopBackendAt(port, runningPid, url, RemainingWait(clock, timeoutMs, 6000));
                }
                if (DeadlinePassed(clock, timeoutMs)) break;
                if (!PortFree(port)) continue;
                Process started = null;
                try
                {
                    started = StartNode(root, boot, port, credentials, stamp);
                    if (WaitHealthy(url, started, RemainingWait(clock, timeoutMs, 25000)))
                    {
                        process = started;
                        baseUrl = url;
                        WriteRuntime(url, started.Id, stamp);
                        KillOtherBackends(started.Id, RemainingWait(clock, timeoutMs, 3000));
                        return baseUrl;
                    }
                    lastError = "本地账号服务没能在规定时间内启动（端口 " + port + "）";
                }
                catch (Exception error) { lastError = error.Message; }
                KillProcess(started, RemainingWait(clock, timeoutMs, 3000));
                ForgetProcess(started);
            }
            if (DeadlinePassed(clock, timeoutMs)) throw new TimeoutException("本机账号服务启动超时");
            throw new InvalidOperationException(String.IsNullOrEmpty(lastError) ? "本机没有可用端口，账号服务无法启动" : lastError);
        }

        static bool DeadlinePassed(Stopwatch clock, int timeoutMs)
        {
            return clock != null && clock.ElapsedMilliseconds >= timeoutMs;
        }

        // 把总时限换算成某一步最多还能等多久；clock == null（不限时）时按原本的固定上限。
        static int RemainingWait(Stopwatch clock, int timeoutMs, int cap)
        {
            if (clock == null) return cap;
            long left = (long)timeoutMs - clock.ElapsedMilliseconds;
            if (left <= 0) return 0;
            return left < cap ? (int)left : cap;
        }

        public static void Stop()
        {
            lock (gate)
            {
                Process running = process;
                process = null;
                baseUrl = null;
                KillProcess(running);

                // 只清掉「确实已经下线」的那条记录：同机可能还有另一个实例正用着这个后端，不能把它的记录删了。
                BackendRuntime data = ReadRuntime();
                if (data != null && !ProcessAlive(data.Pid)) ClearRuntime();
            }
        }

        static bool ProcessAlive(int pid)
        {
            if (pid <= 0) return false;
            try
            {
                Process probe = Process.GetProcessById(pid);
                return probe != null && !probe.HasExited;
            }
            catch { return false; }
        }

        static string RuntimePath() { return Path.Combine(MomoPaths.DataDir(), RuntimeFileName); }

        // 用「体积 + 修改时间」当指纹就够了：每次重新打包生成的 momo-server.cjs 这两项都会变。
        static string BundleStamp(string bundle)
        {
            try
            {
                FileInfo info = new FileInfo(bundle);
                return info.Length + "@" + info.LastWriteTimeUtc.Ticks;
            }
            catch { return String.Empty; }
        }

        static BackendRuntime ReadRuntime()
        {
            try
            {
                string path = RuntimePath();
                if (!File.Exists(path)) return null;
                return new JavaScriptSerializer().Deserialize<BackendRuntime>(File.ReadAllText(path, Encoding.UTF8));
            }
            catch { return null; }
        }

        static void WriteRuntime(string url, int pid, string stamp)
        {
            try
            {
                var data = new BackendRuntime { Url = url, Pid = pid, Stamp = stamp, Started = ProcessStartedUtcTicks(pid) };
                byte[] raw = Encoding.UTF8.GetBytes(new JavaScriptSerializer().Serialize(data));
                Directory.CreateDirectory(MomoPaths.DataDir());
                MomoStorage.WriteBytesAtomic(RuntimePath(), raw);
            }
            catch { }
        }

        // 记下进程真实的启动时间（而不是写记录的时刻），之后凭「pid + 启动时间」就能确认它还是不是原来那只。
        static long ProcessStartedUtcTicks(int pid)
        {
            if (pid <= 0) return 0;
            try
            {
                Process probe = process != null && process.Id == pid ? process : Process.GetProcessById(pid);
                return probe.StartTime.ToUniversalTime().Ticks;
            }
            catch { return 0; }
        }

        static void ClearRuntime()
        {
            try { if (File.Exists(RuntimePath())) File.Delete(RuntimePath()); } catch { }
        }

        static bool RuntimeMatches(BackendRuntime data, string url, string stamp)
        {
            if (data == null || String.IsNullOrEmpty(stamp)) return false;
            if (String.IsNullOrEmpty(data.Url) || String.IsNullOrEmpty(data.Stamp)) return false;
            if (!String.Equals(data.Stamp, stamp, StringComparison.Ordinal)) return false;
            return String.Equals(data.Url, url, StringComparison.OrdinalIgnoreCase);
        }

        // 只结束「确实是本机账号服务」的进程。身份证据按可靠程度依次是：
        //   1) 命令行里带 momo-boot.cjs（启动器脚本的固定名字，别的 node 不会有）；
        //   2) 查不到命令行时，进程启动时间与记录里的一致（容差 3 分钟，防 pid 被别的进程复用）。
        // 以前这里还有一条「启动超过 10 分钟就不动它」的限制，本意是防误杀，结果是更新之后
        // 旧服务永远结束不掉、新服务只能挤到别的端口——每次更新云端连接都出问题，根子就在这里。
        static void KillRecorded(BackendRuntime data, int waitMs)
        {
            if (data == null || data.Pid <= 0) return;
            try
            {
                using (Process stale = Process.GetProcessById(data.Pid))
                {
                    if (!IsBackendProcess(stale, data)) return;
                    KillProcess(stale, waitMs);
                }
                ForgetProcess(data.Pid);
            }
            catch { }
        }

        static bool IsBackendProcess(Process candidate, BackendRuntime record)
        {
            if (candidate == null) return false;
            try
            {
                if (candidate.HasExited) return false;
                if (String.IsNullOrEmpty(candidate.ProcessName) || candidate.ProcessName.IndexOf("node", StringComparison.OrdinalIgnoreCase) < 0) return false;
            }
            catch { return false; }

            List<BackendProcess> known = ListBackendProcesses();
            if (known != null)
            {
                foreach (BackendProcess item in known) if (item.Pid == candidate.Id) return true;
                return false;
            }
            if (record != null && record.Started > 0)
            {
                DateTime recorded = new DateTime(record.Started, DateTimeKind.Utc);
                return Math.Abs((candidate.StartTime.ToUniversalTime() - recorded).TotalMinutes) <= 3;
            }
            return false;
        }

        // 本机所有账号服务进程：只认「node.exe 且命令行里带 momo-boot.cjs」的，别的 node 一律不碰。
        // 系统进程信息查不到时返回 null，调用方据此退回到更保守的判断。
        static List<BackendProcess> ListBackendProcesses()
        {
            try
            {
                var found = new List<BackendProcess>();
                using (var searcher = new ManagementObjectSearcher("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = 'node.exe'"))
                {
                    searcher.Options.Timeout = TimeSpan.FromSeconds(5);
                    using (ManagementObjectCollection rows = searcher.Get())
                    {
                        foreach (ManagementObject row in rows)
                        {
                            try
                            {
                                string command = Convert.ToString(row["CommandLine"]);
                                if (String.IsNullOrEmpty(command) || command.IndexOf(BootFileName, StringComparison.OrdinalIgnoreCase) < 0) continue;
                                int pid = Number(Convert.ToString(row["ProcessId"]));
                                if (pid <= 0) continue;
                                Match tail = Regex.Match(command, @"(\d+)\s*$");
                                int port;
                                var item = new BackendProcess { Pid = pid };
                                if (tail.Success && Int32.TryParse(tail.Groups[1].Value, out port)) item.Port = port;
                                found.Add(item);
                            }
                            finally { try { row.Dispose(); } catch { } }
                        }
                    }
                }
                return found;
            }
            catch { return null; }
        }

        // 清掉其它遗留的账号服务进程（崩溃后没关干净的、以前换端口后留在旧端口上的）。
        // 两只同时跑会平白消耗双倍的云端请求，工作台还可能连到旧代码上。
        static void KillOtherBackends(int keepPid, int waitMs)
        {
            List<BackendProcess> items = ListBackendProcesses();
            if (items == null) return;
            foreach (BackendProcess item in items)
            {
                if (item.Pid <= 0 || item.Pid == keepPid) continue;
                try { using (Process stale = Process.GetProcessById(item.Pid)) KillProcess(stale, waitMs); } catch { }
                ForgetProcess(item.Pid);
            }
        }

        // 结束占着某个端口的旧账号服务，并等它把端口让出来。结束不了（权限不够等）时返回 false，调用方再换端口。
        static bool StopBackendAt(int port, int pid, string url, int waitMs)
        {
            List<BackendProcess> items = ListBackendProcesses();
            if (items != null)
            {
                foreach (BackendProcess item in items)
                {
                    if (item.Pid != pid && item.Port != port) continue;
                    try { using (Process stale = Process.GetProcessById(item.Pid)) KillProcess(stale, waitMs); } catch { }
                }
            }
            else if (pid > 0)
            {
                try { using (Process stale = Process.GetProcessById(pid)) if (IsBackendProcess(stale, null)) KillProcess(stale, waitMs); } catch { }
            }
            if (pid > 0) ForgetProcess(pid);
            // 等端口让出来也用 Stopwatch 计时；waitMs <= 0 表示只剩一次探测机会。
            var clock = Stopwatch.StartNew();
            while (Healthy(url))
            {
                if (waitMs <= 0 || clock.ElapsedMilliseconds >= waitMs) return false;
                Thread.Sleep(200);
            }
            return true;
        }

        static void ForgetProcess(Process started)
        {
            if (started == null) return;
            try { if (process == started) process = null; } catch { process = null; }
        }

        static void ForgetProcess(int pid)
        {
            try { if (process != null && process.Id == pid) process = null; } catch { process = null; }
        }

        static string Value(Dictionary<string, object> data, string key)
        {
            return data != null && data.ContainsKey(key) ? Convert.ToString(data[key]) : null;
        }

        static int Number(string text)
        {
            int value;
            return Int32.TryParse(text, out value) ? value : 0;
        }

        static Process StartNode(string root, string script, int port, AliyunCredentials credentials, string stamp)
        {
            var psi = new ProcessStartInfo();
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WorkingDirectory = Path.GetDirectoryName(script);
            psi.Arguments = "\"" + script + "\" " + port;
            EmbeddedRuntime.UseBundledNode(psi, root);
            // 密钥仅在拉起子进程时以环境变量传递，不写入任何文件，也不进入 exe。
            psi.EnvironmentVariables["ALIYUN_TS_ACCESS_KEY_ID"] = credentials.Id;
            psi.EnvironmentVariables["ALIYUN_TS_ACCESS_KEY_SECRET"] = credentials.Secret;
            psi.EnvironmentVariables["ALIYUN_OSS_ACCESS_KEY_ID"] = credentials.Id;
            psi.EnvironmentVariables["ALIYUN_OSS_ACCESS_KEY_SECRET"] = credentials.Secret;
            // 下面这些不是秘密，内置即可，使用者无需填写。
            psi.EnvironmentVariables["ALIYUN_TS_ENDPOINT"] = "https://AI-study.cn-hangzhou.ots.aliyuncs.com";
            psi.EnvironmentVariables["ALIYUN_TS_INSTANCE_NAME"] = "AI-study";
            psi.EnvironmentVariables["ALIYUN_TS_TABLE_PREFIX"] = "cafe_";
            psi.EnvironmentVariables["ALIYUN_OSS_REGION"] = "oss-cn-shanghai";
            psi.EnvironmentVariables["ALIYUN_OSS_BUCKET"] = "broadfund-gemini";
            psi.EnvironmentVariables["CAFE_DESKTOP_MODE"] = "1";
            psi.EnvironmentVariables["NODE_ENV"] = "production";
            // 让账号服务在健康检查里报告自己加载的是哪一份代码，桌宠据此判断能不能复用。
            psi.EnvironmentVariables["MOMO_BUNDLE_STAMP"] = stamp ?? String.Empty;
            Process started = Process.Start(psi);
            if (started == null) throw new InvalidOperationException("无法启动本地账号服务进程");
            return started;
        }

        // 后端 bundle 只导出 startServer，这里补一个固定内容的最小启动器（重复运行不会改写）。
        static void WriteBootScript(string path)
        {
            const string script =
                "const path = require('node:path');\r\n" +
                "const { startServer } = require('./momo-server.cjs');\r\n" +
                "startServer({ frontendDist: path.join(__dirname, '__no_dist__'), port: Number(process.argv[2] || 8899) });\r\n";
            try { if (File.Exists(path) && File.ReadAllText(path) == script) return; } catch { }
            File.WriteAllText(path, script, new UTF8Encoding(false));
        }

        static bool PortFree(int port)
        {
            TcpListener listener = null;
            try { listener = new TcpListener(IPAddress.Loopback, port); listener.Start(); return true; }
            catch { return false; }
            finally { if (listener != null) { try { listener.Stop(); } catch { } } }
        }

        static bool Healthy(string url) { return Probe(url + "/api/health", 1200); }

        // 读一次本机接口的 JSON 响应；不通、超时或内容不是 JSON 都返回 false。
        static bool TryGetJson(string url, out Dictionary<string, object> data)
        {
            data = null;
            try
            {
                var request = (HttpWebRequest)WebRequest.Create(url);
                request.Proxy = null; // 本机回环不能走系统代理
                request.Method = "GET";
                request.Timeout = 1200;
                request.ReadWriteTimeout = 1200;
                request.KeepAlive = false;
                using (var response = (HttpWebResponse)request.GetResponse())
                {
                    if (response.StatusCode != HttpStatusCode.OK) return false;
                    using (var reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                        data = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(reader.ReadToEnd());
                }
                return data != null;
            }
            catch { data = null; return false; }
        }

        static bool WaitHealthy(string url, Process running, int timeoutMs)
        {
            if (timeoutMs <= 0) return false;
            var clock = Stopwatch.StartNew();
            while (clock.ElapsedMilliseconds < timeoutMs)
            {
                if (Healthy(url)) return true;
                if (running != null) { try { if (running.HasExited) return false; } catch { } }
                Thread.Sleep(350);
            }
            return false;
        }

        static bool Probe(string url, int timeout)
        {
            try
            {
                var request = (HttpWebRequest)WebRequest.Create(url);
                request.Proxy = null; // 本机回环不能走系统代理
                request.Method = "GET";
                request.Timeout = timeout;
                request.ReadWriteTimeout = timeout;
                request.KeepAlive = false;
                using (var response = (HttpWebResponse)request.GetResponse()) return response.StatusCode == HttpStatusCode.OK;
            }
            catch { return false; }
        }

        static void KillProcess(Process running)
        {
            KillProcess(running, 3000);
        }

        // waitMs 是等待进程退出的上限（限时模式下按剩余时间传入，到点不等太久）。
        static void KillProcess(Process running, int waitMs)
        {
            if (running == null) return;
            try { if (!running.HasExited) { running.Kill(); running.WaitForExit(Math.Max(0, waitMs)); } } catch { }
            try { running.Dispose(); } catch { }
        }
    }

    // 首次设置：只让使用者填 AccessKey ID 与 AccessKey Secret 两项，其余全部内置。
    public sealed class AliyunSetupWindow : Window
    {
        readonly TextBox idField;
        readonly PasswordBox secretField;
        readonly TextBlock status;

        public AliyunSetupWindow(string reason)
        {
            Title = "博道咪 · 首次设置";
            Width = 620; Height = 640;
            WindowStyle = WindowStyle.None;
            ResizeMode = ResizeMode.NoResize;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            Background = Brushes.White;
            FontFamily = new FontFamily("Microsoft YaHei UI");
            try { TextSelection.Install(); } catch { }
            try
            {
                using (Stream icon = typeof(AliyunSetupWindow).Assembly.GetManifestResourceStream("momopet.ico"))
                    if (icon != null) Icon = BitmapFrame.Create(icon, BitmapCreateOptions.None, BitmapCacheOption.OnLoad);
            }
            catch { }

            var root = new Grid();
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

            var header = new Grid { Height = 48, Background = Brushes.Transparent, Cursor = Cursors.SizeAll };
            header.ColumnDefinitions.Add(new ColumnDefinition());
            header.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            header.Children.Add(new TextBlock
            {
                Text = "博道咪 · 首次设置", FontSize = 17, FontWeight = FontWeights.SemiBold,
                Foreground = Ink(0x35, 0x2C, 0x27), VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(28, 0, 0, 0)
            });
            var close = new Button
            {
                Content = "×", Width = 40, Height = 34, FontSize = 18, Background = Brushes.Transparent,
                BorderThickness = new Thickness(0), Cursor = Cursors.Hand, Foreground = Ink(0x79, 0x5A, 0x48)
            };
            close.Click += delegate { try { DialogResult = false; } catch { } Close(); };
            Grid.SetColumn(close, 1);
            header.Children.Add(close);
            header.MouseLeftButtonDown += delegate { try { DragMove(); } catch { } };
            root.Children.Add(header);

            var body = new StackPanel { Margin = new Thickness(28, 4, 28, 0) };
            body.Children.Add(Paragraph(reason == null ? "第一次使用，填写一次阿里云访问密钥就好，以后不再询问。" : reason, 13.5, Ink(0x8B, 0x80, 0x77)));
            body.Children.Add(Section("这是什么"));
            body.Children.Add(Paragraph("一对字符串，相当于这套云端存储的账号和密码。程序靠它把聊天记录、社区内容存到云端，大家看到的数据才会是同一份。", 12.5, Ink(0x6E, 0x62, 0x59)));
            body.Children.Add(Section("去哪找"));
            body.Children.Add(Paragraph("阿里云控制台 → 右上角头像 → AccessKey 管理 → 创建 AccessKey。Secret 只在创建时完整显示一次，请先复制下来再填。", 12.5, Ink(0x6E, 0x62, 0x59)));
            body.Children.Add(Section("AccessKey ID"));
            idField = Field();
            body.Children.Add(idField);
            body.Children.Add(Section("AccessKey Secret"));
            secretField = new PasswordBox
            {
                Height = 44, FontSize = 13, Padding = new Thickness(11, 8, 11, 8),
                VerticalContentAlignment = VerticalAlignment.Center, Background = Brushes.White,
                BorderBrush = Ink(0xE9, 0xE1, 0xD9), BorderThickness = new Thickness(1)
            };
            secretField.KeyDown += delegate(object sender, KeyEventArgs e) { if (e.Key == Key.Enter) { Save(); e.Handled = true; } };
            body.Children.Add(secretField);
            var note = Paragraph("密钥只会加密保存在这台电脑上，不会上传，也不会写进程序本身。", 11.5, Ink(0xA1, 0x7A, 0x5E));
            note.Margin = new Thickness(0, 10, 0, 8);
            body.Children.Add(note);
            status = Paragraph(String.Empty, 12, Ink(0xA2, 0x47, 0x32));
            status.MinHeight = 34;
            body.Children.Add(status);

            var scroll = new ScrollViewer
            {
                Content = body, VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled, Padding = new Thickness(0, 0, 6, 0)
            };
            Grid.SetRow(scroll, 1);
            root.Children.Add(scroll);

            var save = new Button
            {
                Content = "保存并继续", Height = 46, Margin = new Thickness(28, 12, 28, 22), FontSize = 14,
                FontWeight = FontWeights.SemiBold, Foreground = Brushes.White,
                Background = Ink(0x96, 0x63, 0x48), BorderThickness = new Thickness(0), Cursor = Cursors.Hand,
                IsDefault = true
            };
            save.Click += delegate { Save(); };
            Grid.SetRow(save, 2);
            root.Children.Add(save);

            Content = root;
        }

        static Brush Ink(int r, int g, int b) { return new SolidColorBrush(Color.FromRgb((byte)r, (byte)g, (byte)b)); }

        static TextBlock Paragraph(string text, double size, Brush color)
        {
            return new TextBlock
            {
                Text = text == null ? String.Empty : text, FontSize = size, Foreground = color,
                TextWrapping = TextWrapping.Wrap, LineHeight = size * 1.65, Margin = new Thickness(0, 0, 0, 8)
            };
        }

        static TextBlock Section(string text)
        {
            return new TextBlock
            {
                Text = text, FontSize = 12, FontWeight = FontWeights.SemiBold,
                Foreground = Ink(0x8B, 0x5A, 0x3C), Margin = new Thickness(0, 12, 0, 6)
            };
        }

        static TextBox Field()
        {
            return new TextBox
            {
                Height = 44, FontSize = 13, Padding = new Thickness(11, 8, 11, 8),
                VerticalContentAlignment = VerticalAlignment.Center, Background = Brushes.White,
                BorderBrush = Ink(0xE9, 0xE1, 0xD9), BorderThickness = new Thickness(1)
            };
        }

        void Save()
        {
            if (status == null) return;
            try
            {
                MomoBackend.SaveCredentials(idField.Text, secretField.Password);
                secretField.Clear();
            }
            catch (Exception error) { status.Text = error.Message; return; }
            try { DialogResult = true; } catch { }
            Close();
        }
    }
}
