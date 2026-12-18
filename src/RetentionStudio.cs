using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

using System.Collections.Generic;
using System.Globalization;
using System.Security.Cryptography;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;

using System.Reflection;
using System.Web.Script.Serialization;
namespace MomoPetApp
{
    public partial class PetController
    {
        // 博道电商平台：retention-studio 以独立服务方式运行，桌宠只负责
        // 「释放 exe → 拉起进程 → 等锁文件报告真实端口 → 用应用模式窗口打开」。
        // 打开时用 Chromium 内核的 --app 模式：没有地址栏和标签页，任务栏是独立应用窗口。
        const int StudioPortSeed = 5178;
        // 整个「点击打开 → 窗口出来」的总时限：后台卡住时到点就收尾，不让气泡和白底启动画面一直挂着。
        const int StudioOpenTimeoutMs = 60000;
        // 打开路径上给「拉起本机账号服务」的时间上限；超时就按离线/已有配置继续打开，不再干等端口轮询。
        const int StudioCloudTimeoutMs = 6000;
        bool studioBusy;
        int studioOpenSerial;
        DispatcherTimer studioOpenWatchdog;
        // 每次点击「打开」都发一个尝试标记：看门狗超时后把旧标记置为作废，
        // 旧后台线程在破坏性动作（结束旧进程 / 解压 / 拉起进程）前看到作废就立刻收手，不再碰进程、窗口和文件。
        sealed class StudioOpenAttempt
        {
            public int Ticket;
            public volatile bool Cancelled;
        }
        volatile StudioOpenAttempt studioOpenAttempt;
        // 释放工作台 exe 是共享 .tmp 目录的临界区，串行执行，避免两次尝试同时解压互相踩。
        // 「取消校验 + 拉起进程」放在另一把短锁里，看门狗也在同一把锁里作废，保证超时后旧线程不会再拉起进程。
        readonly object studioExtractGate = new object();
        readonly object studioStartGate = new object();
        Window studioNoticeWindow;
        DispatcherTimer studioNoticeTimer;

        void OpenRetentionStudio()
        {
            if (studioBusy)
            {
                React("工作台正在启动，稍等一下～", false);
                return;
            }
            studioBusy = true;
            var attempt = new StudioOpenAttempt { Ticket = ++studioOpenSerial };
            studioOpenAttempt = attempt;
            React("正在打开博道电商平台…", true);
            ShowStudioSplash();
            StartStudioOpenWatchdog(attempt);
            ThreadPool.QueueUserWorkItem(delegate
            {
                string failure = null;
                int port = 0;
                try { port = LaunchOrReuseStudio(attempt); }
                catch (Exception error) { failure = error.Message; }
                string message = failure;
                int ready = port;
                UiPost(delegate { FinishStudioOpen(attempt, ready, message); });
            });
        }

        bool IsStudioAttemptActive(StudioOpenAttempt attempt)
        {
            return attempt != null && !attempt.Cancelled && ReferenceEquals(studioOpenAttempt, attempt);
        }

        // 后台线程的中间态气泡按本次尝试过滤，免得旧线程把新一轮的提示覆盖掉。
        void UiPostStudio(StudioOpenAttempt attempt, Action action)
        {
            UiPost(delegate { if (IsStudioAttemptActive(attempt)) action(); });
        }

        // 看门狗只在 UI 线程上跑：后台流程超时后作废本次尝试、复位忙碌标记、收起启动画面，让右键和再次点击立刻恢复。
        void StartStudioOpenWatchdog(StudioOpenAttempt attempt)
        {
            StopStudioOpenWatchdog();
            var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(StudioOpenTimeoutMs) };
            timer.Tick += delegate
            {
                timer.Stop();
                if (ReferenceEquals(studioOpenWatchdog, timer)) studioOpenWatchdog = null;
                if (!studioBusy || !ReferenceEquals(studioOpenAttempt, attempt)) return;
                lock (studioStartGate) { attempt.Cancelled = true; }
                studioOpenAttempt = null;
                studioBusy = false;
                CloseStudioSplash();
                React("打开工作台有点慢，先停在这里啦，再点一次试试～", false);
            };
            studioOpenWatchdog = timer;
            timer.Start();
        }

        void StopStudioOpenWatchdog()
        {
            DispatcherTimer timer = studioOpenWatchdog;
            studioOpenWatchdog = null;
            if (timer == null) return;
            try { timer.Stop(); } catch { }
        }

        // 本次启动的结果回到 UI 线程再落地；如果已经超时作废（尝试对象对不上），旧的后台结果直接丢弃。
        void FinishStudioOpen(StudioOpenAttempt attempt, int port, string failure)
        {
            if (!ReferenceEquals(studioOpenAttempt, attempt)) return;
            attempt.Cancelled = true;
            studioOpenAttempt = null;
            studioBusy = false;
            StopStudioOpenWatchdog();
            if (failure != null)
            {
                CloseStudioSplash();
                React("工作台没能打开…", false);
                ShowStudioNotice("启动失败：" + failure + "\n\n稍后再点一次即可，数据不会丢失。");
                return;
            }
            if (port <= 0)
            {
                CloseStudioSplash();
                React("工作台没能打开…", false);
                ShowStudioNotice("启动失败：没有拿到工作台的服务地址。\n\n稍后再点一次即可，数据不会丢失。");
                return;
            }
            try { OpenStudioPage(port); }
            catch (Exception error)
            {
                CloseStudioSplash();
                React("工作台没能打开…", false);
                ShowStudioNotice("启动失败：" + error.Message + "\n\n稍后再点一次即可，数据不会丢失。");
            }
        }

        // 打开工作台的失败/兜底提示：非模态、不抢焦点，不会像模态弹窗那样禁用桌宠的右键菜单。
        // 同一时间只留一个提示（先关旧窗）；先按尺寸定位再显示，避免弹出后跳一下；12 秒后自动收起。
        void ShowStudioNotice(string message)
        {
            try
            {
                CloseStudioNotice();
                var toast = new Window { Width = 360, SizeToContent = SizeToContent.Height, WindowStyle = WindowStyle.None, AllowsTransparency = true, Background = Brushes.Transparent, ShowInTaskbar = false, Topmost = true, ShowActivated = false, Opacity = 0 };
                Ui.StyleWindow(toast);
                var border = new Border { CornerRadius = new CornerRadius(14), Margin = new Thickness(4, 4, 10, 10) }; Ui.StyleCard(border); border.Padding = new Thickness(0);
                var layout = new Grid(); layout.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(4) }); layout.ColumnDefinitions.Add(new ColumnDefinition());
                layout.Children.Add(new Border { Background = Ui.Accent, CornerRadius = new CornerRadius(14, 0, 0, 14) });
                var stack = new StackPanel { Margin = new Thickness(14, 13, 14, 11) };
                stack.Children.Add(new TextBlock { Text = "博道电商平台", FontSize = 15, FontWeight = FontWeights.Bold, Foreground = Ui.Ink });
                stack.Children.Add(new TextBlock { Text = message, TextWrapping = TextWrapping.Wrap, FontSize = 14, Foreground = Ui.Ink, Margin = new Thickness(0, 9, 0, 9) });
                var ok = MakeButton("知道啦", Ui.Accent); ok.Foreground = Brushes.White; ok.HorizontalAlignment = HorizontalAlignment.Right; ok.Width = 90; ok.Click += delegate { toast.Close(); };
                stack.Children.Add(ok); Grid.SetColumn(stack, 1); layout.Children.Add(stack); border.Child = layout; toast.Content = border;
                var work = SystemParameters.WorkArea;
                toast.Left = work.Right - toast.Width - 18;
                toast.Top = work.Bottom - 220 - 18;
                toast.Show();
                toast.UpdateLayout();
                double actualHeight = toast.ActualHeight > 0 ? toast.ActualHeight : 140;
                toast.Top = work.Bottom - actualHeight - 18;
                toast.Opacity = 1;
                Ui.AnimateToastIn(border);
                studioNoticeWindow = toast;
                var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(12000) };
                timer.Tick += delegate
                {
                    timer.Stop();
                    if (ReferenceEquals(studioNoticeWindow, toast)) CloseStudioNotice();
                    else { try { toast.Close(); } catch { } }
                };
                studioNoticeTimer = timer;
                toast.Closed += delegate
                {
                    try { timer.Stop(); } catch { }
                    if (ReferenceEquals(studioNoticeWindow, toast)) { studioNoticeTimer = null; studioNoticeWindow = null; }
                };
                timer.Start();
            }
            catch { }
        }

        void CloseStudioNotice()
        {
            DispatcherTimer timer = studioNoticeTimer;
            studioNoticeTimer = null;
            if (timer != null) { try { timer.Stop(); } catch { } }
            Window old = studioNoticeWindow;
            studioNoticeWindow = null;
            if (old != null) { try { old.Close(); } catch { } }
        }

        // 已有实例在跑就直接复用；否则拉起新进程，并等它把端口写进锁文件。
        // 每个破坏性动作前都确认本次尝试仍有效：超时作废的旧线程到这里就安全退出，不碰新尝试的进程和窗口。
        int LaunchOrReuseStudio(StudioOpenAttempt attempt)
        {
            if (!IsStudioAttemptActive(attempt)) return 0;
            string studioDir = Path.Combine(dataDir, "studio-data");
            Directory.CreateDirectory(studioDir);
            string lockPath = Path.Combine(studioDir, "studio.lock.json");

            int running = StudioLockPort(lockPath);
            if (running > 0 && StudioReachable(running))
            {
                // 复用之前先把连接信息刷新一遍：账号服务可能已经换了端口，登录令牌也可能换过了。
                StudioCloudInfo reuseCloud = ResolveStudioCloud(StudioCloudTimeoutMs);
                if (!IsStudioAttemptActive(attempt)) return 0;
                WriteStudioCloudFile(reuseCloud);

                // 旧版工作台还在跑时不能直接复用，否则换了新 exe、界面仍是老代码。
                if (StudioUpToDate()) return running;

                // 后台线程不能直接改界面，必须回到 UI 线程（按本次尝试过滤，免得盖掉新一轮提示）
                UiPostStudio(attempt, delegate { React("正在把工作台更新到最新版本…", true); });
                StopRunningStudio(lockPath, running, attempt);
                if (!IsStudioAttemptActive(attempt)) return 0;
            }

            if (!IsStudioAttemptActive(attempt)) return 0;
            string exe;
            lock (studioExtractGate)
            {
                // 旧尝试可能刚在解压里被超时作废：进锁后再确认一次，作废就不碰共享的 .tmp 目录。
                if (!IsStudioAttemptActive(attempt)) return 0;
                exe = EmbeddedRuntime.EnsureRetentionStudio();
            }
            if (!IsStudioAttemptActive(attempt)) return 0;

            // 云端连接信息解析有总时限；超时就按本次不带云端连接继续开本地工作台，不拖住打开流程。
            StudioCloudInfo cloud = ResolveStudioCloud(StudioCloudTimeoutMs);
            if (!IsStudioAttemptActive(attempt)) return 0;

            var psi = new ProcessStartInfo(exe);
            psi.UseShellExecute = false;
            psi.CreateNoWindow = true;
            psi.WorkingDirectory = Path.GetDirectoryName(exe);
            psi.EnvironmentVariables["STUDIO_DATA_DIR"] = studioDir;
            psi.EnvironmentVariables["STUDIO_NO_BROWSER"] = "1";
            psi.EnvironmentVariables["PORT"] = StudioPortSeed.ToString();
            ApplyCloudEnvironment(psi, cloud);

            Process started;
            lock (studioStartGate)
            {
                // 取消校验和拉起放在同一把锁里（看门狗也在同一把锁里作废），超时后旧线程不会再冒出一个进程。
                if (!IsStudioAttemptActive(attempt)) return 0;
                started = Process.Start(psi);
                if (started == null) throw new InvalidOperationException("无法启动工作台进程");
            }

            var clock = Stopwatch.StartNew();
            while (clock.ElapsedMilliseconds < 30000)
            {
                if (!IsStudioAttemptActive(attempt)) return 0;
                int port = StudioLockPort(lockPath);
                if (port > 0 && StudioReachable(port)) return port;
                if (started.HasExited && port <= 0)
                    throw new InvalidOperationException("工作台进程已退出（退出码 " + started.ExitCode + "）");
                Thread.Sleep(400);
            }
            throw new InvalidOperationException("等待工作台启动超时（30 秒）");
        }
        // 工作台与账号服务之间的连接信息。除了启动时经环境变量注入，还写进数据目录里的 studio-cloud.json。
        // 环境变量进了进程就改不了，而账号服务换端口、退出重登换令牌都发生在工作台运行期间；
        // 工作台每次请求前都会看一眼这个文件有没有更新，不必重启就能用上最新的地址和令牌。
        // 这份令牌只对本机账号服务有效（服务只监听本机回环地址），文件与工作台数据放在同一个目录。
        const string StudioCloudFileName = "studio-cloud.json";

        sealed class StudioCloudInfo
        {
            public string Server;
            public string Base;
            public string Token;
            public string Error;
            public bool TimedOut;
        }

        int studioCloudHooked;

        // 账号服务地址一变（更新后重启、换了端口）就重写连接文件，正在运行的工作台随之切到新地址。
        void HookStudioCloud()
        {
            if (Interlocked.Exchange(ref studioCloudHooked, 1) != 0) return;
            MomoBackend.AddressChanged += delegate
            {
                ThreadPool.QueueUserWorkItem(delegate { try { WriteStudioCloudFile(); } catch { } });
            };
        }

        // 工作台的身份由服务端统一校验：桌宠只把「本机账号服务地址 + 当前登录会话」
        // 交进去，增删改都按账号落到共享平台，本机不再保存、也不再下发 AccessKey。
        // 任何一步失败都把原因带出来，工作台会显示，避免「一直卡在云端同步、又看不到原因」。
        StudioCloudInfo ResolveStudioCloud()
        {
            return ResolveStudioCloud(0);
        }

        // ensureTimeoutMs > 0：给「拉起本机账号服务」设总时限（打开工作台路径用）。
        // 超时就把云端连接降级为本次先不带，让本地工作台继续启动，不把打开流程拖住。
        StudioCloudInfo ResolveStudioCloud(int ensureTimeoutMs)
        {
            var info = new StudioCloudInfo();
            if (!IsMomoSignedIn())
            {
                info.Error = "还没有登录博道咪账号";
                return info;
            }
            string server = MomoBackend.BaseUrl;
            if (String.IsNullOrWhiteSpace(server))
            {
                try
                {
                    server = ensureTimeoutMs > 0
                        ? MomoBackend.EnsureStarted(AppDomain.CurrentDomain.BaseDirectory, ensureTimeoutMs)
                        : MomoBackend.EnsureStarted(AppDomain.CurrentDomain.BaseDirectory);
                }
                catch (TimeoutException)
                {
                    server = null;
                    info.TimedOut = true;
                    info.Error = "本机账号服务启动较慢，本次先跳过云端连接";
                }
                catch (Exception ex)
                {
                    server = null;
                    info.Error = "本机账号服务启动失败：" + ex.Message;
                }
            }
            if (String.IsNullOrWhiteSpace(server))
            {
                if (info.Error == null) info.Error = "拿不到本机账号服务地址";
                return info;
            }
            info.Server = server.TrimEnd('/');
            info.Base = info.Server + "/api/studio";
            info.Token = momoToken;
            return info;
        }

        void WriteStudioCloudFile()
        {
            WriteStudioCloudFile(ResolveStudioCloud(0));
        }

        void WriteStudioCloudFile(StudioCloudInfo info)
        {
            HookStudioCloud();
            if (info == null || info.TimedOut) return;
            try
            {
                string dir = Path.Combine(dataDir, "studio-data");
                Directory.CreateDirectory(dir);
                var data = new Dictionary<string, object>
                {
                    { "server", info.Server ?? String.Empty },
                    { "base", info.Base ?? String.Empty },
                    { "token", info.Token ?? String.Empty },
                    { "error", info.Error ?? String.Empty },
                    { "updatedAt", DateTime.UtcNow.Ticks }
                };
                MomoStorage.WriteTextAtomic(Path.Combine(dir, StudioCloudFileName), new JavaScriptSerializer().Serialize(data), new UTF8Encoding(false));
            }
            catch { }
        }

        // 调用方先用 ResolveStudioCloud(时限) 解析好再传进来，避免同一次打开里重复解析、重复等待。
        void ApplyCloudEnvironment(ProcessStartInfo psi, StudioCloudInfo info)
        {
            if (info == null) return;
            if (info.Error != null) psi.EnvironmentVariables["STUDIO_CLOUD_ERROR"] = info.Error;
            if (info.Base == null) return;
            psi.EnvironmentVariables["STUDIO_API_BASE"] = info.Base;
            psi.EnvironmentVariables["STUDIO_TOKEN"] = info.Token;
            WriteStudioCloudFile(info);
        }

        // 锁文件是唯一可信的端口来源：端口被占用时服务会自动顺延，不能写死 5178。
        int StudioLockPort(string lockPath)
        {
            for (int attempt = 0; attempt < 3; attempt++)
            {
                try
                {
                    if (!File.Exists(lockPath)) return 0;
                    string text = File.ReadAllText(lockPath, Encoding.UTF8);
                    Match match = Regex.Match(text, "\"port\"\\s*:\\s*([0-9]+)");
                    if (!match.Success) return 0;
                    int port;
                    return Int32.TryParse(match.Groups[1].Value, out port) ? port : 0;
                }
                catch (IOException) { Thread.Sleep(60); }
                catch { return 0; }
            }
            return 0;
        }

        bool StudioReachable(int port)
        {
            try
            {
                var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/cloud/config");
                request.Proxy = null; // 本机回环不能走系统代理
                request.Method = "GET";
                request.Timeout = 1500;
                request.ReadWriteTimeout = 1500;
                request.KeepAlive = false;
                using (var response = (HttpWebResponse)request.GetResponse())
                    return response.StatusCode == HttpStatusCode.OK;
            }
            catch { return false; }
        }

        // 关闭旧版工作台，全程自动，不需要使用者去任务管理器手动操作：
        // 1. 新版有 shutdown 接口：请它把同步队列落盘后自己退出，最多等 8 秒；
        // 2. 旧版没有这个接口、或没在时限内退出：按锁文件里的 pid 直接结束进程
        //    （先核对进程名，避免误杀复用了同一 pid 的无关进程）；
        // 3. 锁文件里的 pid 已经对不上时，兜底结束所有同名的工作台进程。
        void StopRunningStudio(string lockPath, int port, StudioOpenAttempt attempt)
        {
            if (!IsStudioAttemptActive(attempt)) return;
            int pid = StudioLockPid(lockPath);
            bool requested = false;
            try
            {
                var request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/api/shutdown");
                request.Proxy = null;
                request.Method = "POST";
                request.ContentLength = 0;
                request.Timeout = 2500;
                request.ReadWriteTimeout = 2500;
                request.KeepAlive = false;
                using (var response = (HttpWebResponse)request.GetResponse())
                    requested = response.StatusCode == HttpStatusCode.OK;
            }
            catch { }

            if (!IsStudioAttemptActive(attempt)) return;
            if (requested && WaitStudioGone(pid, port, 8000, attempt))
            {
                if (!IsStudioAttemptActive(attempt)) return;
                RemoveStudioLock(lockPath);
                CloseStudioWindows(attempt);
                return;
            }
            if (!IsStudioAttemptActive(attempt)) return;

            UiPostStudio(attempt, delegate { React(requested ? "旧工作台还没退完，帮它直接结束…" : "正在结束旧版工作台…", true); });

            if (pid > 0 && IsStudioAttemptActive(attempt) && KillStudioProcess(pid) && WaitStudioGone(pid, port, 5000, attempt))
            {
                if (!IsStudioAttemptActive(attempt)) return;
                RemoveStudioLock(lockPath);
                CloseStudioWindows(attempt);
                return;
            }
            if (!IsStudioAttemptActive(attempt)) return;

            foreach (Process candidate in Process.GetProcessesByName("retention-studio"))
            {
                try
                {
                    if (!IsStudioAttemptActive(attempt)) break;
                    int id = candidate.Id;
                    candidate.Close();
                    KillStudioProcess(id);
                }
                catch { }
            }
            if (!IsStudioAttemptActive(attempt)) return;
            var clock = Stopwatch.StartNew();
            while (StudioReachable(port) && clock.ElapsedMilliseconds < 10000)
            {
                if (!IsStudioAttemptActive(attempt)) return;
                Thread.Sleep(200);
            }
            if (!IsStudioAttemptActive(attempt)) return;
            RemoveStudioLock(lockPath);
            if (StudioReachable(port))
                throw new InvalidOperationException("端口 " + port + " 被别的程序占用，工作台没法换成新版本。重启电脑后再点一次即可。");
            CloseStudioWindows(attempt);
        }

        // 等旧工作台真正退出：进程不在了，并且端口上也没有服务在应答；本次尝试作废时立刻放弃等待。
        bool WaitStudioGone(int pid, int port, int timeoutMs, StudioOpenAttempt attempt)
        {
            var clock = Stopwatch.StartNew();
            while (clock.ElapsedMilliseconds < timeoutMs)
            {
                if (!IsStudioAttemptActive(attempt)) return false;
                bool processGone = true;
                if (pid > 0)
                {
                    try
                    {
                        using (Process old = Process.GetProcessById(pid)) processGone = old.HasExited;
                    }
                    catch (ArgumentException) { processGone = true; }
                    catch { }
                }
                if (processGone && !StudioReachable(port)) return true;
                Thread.Sleep(250);
            }
            return false;
        }

        void RemoveStudioLock(string lockPath)
        {
            try { if (File.Exists(lockPath)) File.Delete(lockPath); }
            catch { }
        }

        // 只结束确实叫 retention-studio 的进程；返回是否已经不存在。
        bool KillStudioProcess(int pid)
        {
            try
            {
                using (Process target = Process.GetProcessById(pid))
                {
                    if (target.HasExited) return true;
                    if (!String.Equals(target.ProcessName, "retention-studio", StringComparison.OrdinalIgnoreCase)) return false;
                    target.Kill();
                    target.WaitForExit(8000);
                    return true;
                }
            }
            catch (ArgumentException) { return true; }
            catch { return false; }
        }

        // 旧工作台的窗口是浏览器里打开的应用窗口，服务结束后它只会显示连接失败。
        // 这里像点右上角 × 一样温和地关掉它；关不掉就留着，不影响新窗口打开。
        void CloseStudioWindows(StudioOpenAttempt attempt)
        {
            // 本次尝试已作废时不再关窗口，避免旧线程把新一轮刚开的窗口关掉。
            if (!IsStudioAttemptActive(attempt)) return;
            string profile = Path.Combine(dataDir, "studio-window");
            var targets = new List<Process>();
            try
            {
                using (var searcher = new System.Management.ManagementObjectSearcher(
                    "SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = 'msedge.exe' OR Name = 'chrome.exe'"))
                using (var found = searcher.Get())
                {
                    foreach (System.Management.ManagementObject item in found)
                    {
                        string command = Convert.ToString(item["CommandLine"], CultureInfo.InvariantCulture) ?? "";
                        if (command.IndexOf(profile, StringComparison.OrdinalIgnoreCase) < 0) continue;
                        int id;
                        if (!Int32.TryParse(Convert.ToString(item["ProcessId"], CultureInfo.InvariantCulture), out id)) continue;
                        try { targets.Add(Process.GetProcessById(id)); } catch { }
                    }
                }
            }
            catch { return; }
            foreach (Process target in targets)
            {
                // 关到一半本次尝试被作废也不继续，免得把新一轮刚开的窗口顺手关掉。
                if (!IsStudioAttemptActive(attempt)) return;
                try { if (!target.HasExited) target.CloseMainWindow(); } catch { }
                finally { try { target.Close(); } catch { } }
            }
        }
        // 已释放的工作台副本是否与当前 exe 一致：不一致说明还是旧版，要重启替换。
        bool StudioUpToDate()
        {
            string target = Path.Combine(dataDir, "app", "retention-studio.exe");
            string stamp;
            try { stamp = File.GetLastWriteTimeUtc(System.Reflection.Assembly.GetEntryAssembly().Location).Ticks.ToString(); }
            catch { return false; }
            try { return File.Exists(target) && File.ReadAllText(target + ".ver").Trim() == stamp; }
            catch { return false; }
        }

        // 锁文件里的 pid 是关闭旧实例的唯一可靠线索。
        int StudioLockPid(string lockPath)
        {
            try
            {
                if (!File.Exists(lockPath)) return 0;
                string text = File.ReadAllText(lockPath, Encoding.UTF8);
                Match match = Regex.Match(text, "\"pid\"\\s*:\\s*([0-9]+)");
                int pid;
                return match.Success && Int32.TryParse(match.Groups[1].Value, out pid) ? pid : 0;
            }
            catch { return 0; }
        }

        void OpenStudioPage(int port)
        {
            string url = "http://127.0.0.1:" + port + "/";

            // 首选应用模式：Edge / Chrome 的 --app 打开后就是一个没有地址栏、
            // 没有标签页、任务栏单独一个图标的窗口，用起来跟桌面软件一样。
            string browser = FindAppBrowser();
            if (browser != null)
            {
                string profileDir = Path.Combine(dataDir, "studio-window");
                try { Directory.CreateDirectory(profileDir); } catch { }
                try
                {
                    var psi = new ProcessStartInfo(browser);
                    psi.UseShellExecute = false;
                    psi.WorkingDirectory = Path.GetDirectoryName(browser);
                    psi.Arguments = "--app=" + url
                        + " --window-size=1440,900"
                        + " --no-first-run --no-default-browser-check"
                        + " --user-data-dir=\"" + profileDir + "\"";
                    Process.Start(psi);
                    CloseStudioSplash(900);
                    React("工作台开好啦～", true);
                    return;
                }
                catch { }
            }

            // 兜底：机器上没有 Edge/Chrome 时，仍然用系统默认浏览器打开，
            // 功能不受影响，只是会带地址栏。
            try
            {
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
                CloseStudioSplash(600);
                React("工作台开好啦，去浏览器看看～", true);
            }
            catch (Exception error)
            {
                CloseStudioSplash();
                React("浏览器没能打开…", false);
                ShowStudioNotice("工作台已经启动，但页面没能自动打开。\n请在浏览器里访问：\n" + url + "\n\n" + error.Message);
            }
        }

        // 找一个支持 --app 应用模式的 Chromium 浏览器；找不到就返回 null。
        string FindAppBrowser()
        {
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
            string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
            string[] candidates = new string[]
            {
                Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(local, @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(local, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe")
            };
            foreach (string candidate in candidates)
            {
                try { if (File.Exists(candidate)) return candidate; }
                catch { }
            }
            return null;
        }
    

    
        // 发布更新：安装包和版本清单都在云端（scope=releases, id=latest），
        // 工作台里「云同步 → 发布新版本」上传一次，所有人共享同一份。
        // 桌宠启动后静默问一次「有没有比我新的版本」，只有确实更新才出声；
        // 同一个版本只提醒一次，不会每次开机都烦人。
        const string ReleaseScope = "releases";
        const string ReleaseItemId = "latest";

        bool petUpdateBusy;
        bool petUpdatePrompted;
        bool petUpdateDownloading;
        string petUpdateVersion;
        string petUpdateSha;
        string petUpdateBlobKey;
        MenuItem petUpdateMenu;
        DispatcherTimer petUpdateTimer;

        string PetUpdateStatePath { get { return Path.Combine(dataDir, "update", "state.json"); } }

        void SchedulePetUpdateCheck()
        {
            // 启动后先让界面稳住，再静默查一次；之后每 6 小时查一次（桌宠常年挂着）。
            ThreadPool.QueueUserWorkItem(delegate
            {
                Thread.Sleep(12000);
                CheckPetUpdateQuietly();
            });
            petUpdateTimer = new DispatcherTimer { Interval = TimeSpan.FromHours(6) };
            petUpdateTimer.Tick += delegate { CheckPetUpdateQuietly(); };
            petUpdateTimer.Start();
        }

        void CheckPetUpdateQuietly()
        {
            if (petUpdateBusy || petUpdatePrompted) return;
            if (!IsMomoSignedIn()) return;
            petUpdateBusy = true;
            ThreadPool.QueueUserWorkItem(delegate
            {
                Dictionary<string, object> release = null;
                string localSha = "";
                try
                {
                    release = FetchLatestRelease();
                    if (release != null) localSha = LocalExeSha256();
                }
                catch { release = null; }
                finally { petUpdateBusy = false; }

                // 查不到、没发布过、没网：一律闭嘴，不打扰使用。
                if (release == null) return;
                string version = MapText(release, "version");
                string remoteSha = MapText(release, "sha256");
                if (String.IsNullOrWhiteSpace(version)) return;
                if (String.IsNullOrWhiteSpace(remoteSha) || String.IsNullOrWhiteSpace(localSha)) return;
                if (String.Equals(remoteSha, localSha, StringComparison.OrdinalIgnoreCase)) return;
                if (IsLocalBuildNewer(release)) return;
                if (ReadPetUpdateNotice() == version + "|" + remoteSha) return;

                string notes = MapText(release, "notes");
                string blobKey = MapText(release, "blobKey");
                UiPost(delegate { OfferPetUpdate(version, notes, remoteSha, blobKey); });
            });
        }

        // 手动检查更新：桌面右键「检查更新」点进来。
        // 和后台静默检查不同：不管结果是「已是最新 / 云端还没发布 / 没登录 / 网络失败」都要明确说出来，
        // 而且不因为「这个版本提醒过」就沉默——用户主动问，就一定要有答复。
        void CheckPetUpdateManually()
        {
            if (petUpdateDownloading) { React("新版本还在下载，先等一下下～", false); return; }
            if (petUpdateBusy) { React("正在检查更新，稍等一下…", false); return; }
            if (!IsMomoSignedIn())
            {
                React("先在「桌宠账号」登录，才能检查更新哦", false);
                MessageBox.Show("请先在「桌宠账号」里登录，然后才能检查更新。", "博道咪 更新", MessageBoxButton.OK, MessageBoxImage.Information);
                return;
            }
            petUpdateBusy = true;
            React("正在检查有没有新版本…", false);
            ThreadPool.QueueUserWorkItem(delegate
            {
                Dictionary<string, object> release = null;
                string localSha = "";
                string failure = null;
                try
                {
                    release = FetchLatestRelease();
                    if (release != null) localSha = LocalExeSha256();
                }
                catch (Exception error) { failure = error.Message; release = null; }
                finally { petUpdateBusy = false; }

                string broken = failure;
                Dictionary<string, object> data = release;
                string sha = localSha;
                UiPost(delegate
                {
                    if (broken != null)
                    {
                        React("检查更新失败，网络好像不太顺…", false);
                        MessageBox.Show("检查更新失败：" + broken, "博道咪 更新", MessageBoxButton.OK, MessageBoxImage.Warning);
                        return;
                    }
                    if (data == null)
                    {
                        React("云端还没有发布新版本", false);
                        MessageBox.Show("云端还没有发布过新版本，稍后再来试试吧。", "博道咪 更新", MessageBoxButton.OK, MessageBoxImage.Information);
                        return;
                    }
                    string version = MapText(data, "version");
                    string remoteSha = MapText(data, "sha256");
                    if (String.IsNullOrWhiteSpace(version))
                    {
                        React("云端版本信息不完整，检查失败", false);
                        return;
                    }
                    if (String.IsNullOrWhiteSpace(remoteSha) || String.IsNullOrWhiteSpace(sha))
                    {
                        React("本地版本信息读不出来，检查失败", false);
                        return;
                    }
                    if (String.Equals(remoteSha, sha, StringComparison.OrdinalIgnoreCase))
                    {
                        React("已经是最新版本 " + version + " 啦", true);
                        MessageBox.Show("已经是最新版本 " + version + "。", "博道咪 更新", MessageBoxButton.OK, MessageBoxImage.Information);
                        return;
                    }
                    petUpdatePrompted = false;
                    OfferPetUpdate(version, MapText(data, "notes"), remoteSha, MapText(data, "blobKey"));
                });
            });
        }
        Dictionary<string, object> FetchLatestRelease()
        {
            string server = MomoServer();
            if (String.IsNullOrWhiteSpace(server)) return null;
            string url = server + "/api/studio/items/one?scope=" + ReleaseScope + "&id=" + ReleaseItemId;
            var request = (HttpWebRequest)WebRequest.Create(url);
            request.Proxy = null; // 本机回环不能走系统代理
            request.Method = "GET";
            request.Timeout = 8000;
            request.ReadWriteTimeout = 8000;
            request.KeepAlive = false;
            if (!String.IsNullOrWhiteSpace(momoToken)) request.Headers[HttpRequestHeader.Authorization] = "Bearer " + momoToken;

            string text;
            try
            {
                using (var response = (HttpWebResponse)request.GetResponse())
                using (var reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                    text = reader.ReadToEnd();
            }
            catch (WebException web)
            {
                // 404 表示云端还没发布过版本，这不是故障。
                var failed = web.Response as HttpWebResponse;
                if (failed != null && failed.StatusCode == HttpStatusCode.NotFound) return null;
                throw;
            }

            var root = new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<Dictionary<string, object>>(text);
            object itemRaw;
            if (root == null || !root.TryGetValue("item", out itemRaw)) return null;
            var item = itemRaw as Dictionary<string, object>;
            if (item == null) return null;
            object bodyRaw;
            if (!item.TryGetValue("body", out bodyRaw)) return null;
            string body = bodyRaw as string;
            if (String.IsNullOrWhiteSpace(body)) return null;
            return new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<Dictionary<string, object>>(body);
        }

        static string MapText(Dictionary<string, object> map, string key)
        {
            object value;
            if (map == null || !map.TryGetValue(key, out value) || value == null) return "";
            return Convert.ToString(value, CultureInfo.InvariantCulture).Trim();
        }

        static string CurrentExePath()
        {
            try
            {
                var assembly = System.Reflection.Assembly.GetEntryAssembly();
                if (assembly != null && !String.IsNullOrWhiteSpace(assembly.Location)) return assembly.Location;
            }
            catch { }
            try { return Process.GetCurrentProcess().MainModule.FileName; }
            catch { return ""; }
        }

        // 用「自己这个 exe 的 sha256」跟云端发布的比：字节一致就是最新，
        // 这样不依赖版本号写法，也不受系统时间影响。结果按文件大小+修改时间缓存。
        string LocalExeSha256()
        {
            string path = CurrentExePath();
            if (String.IsNullOrWhiteSpace(path) || !File.Exists(path)) return "";
            var info = new FileInfo(path);
            string stamp = info.Length.ToString(CultureInfo.InvariantCulture) + ":" + info.LastWriteTimeUtc.Ticks.ToString(CultureInfo.InvariantCulture);
            string cachePath = Path.Combine(dataDir, "update", "local-sha.json");
            try
            {
                if (File.Exists(cachePath))
                {
                    var cache = new System.Web.Script.Serialization.JavaScriptSerializer()
                        .Deserialize<Dictionary<string, object>>(File.ReadAllText(cachePath, Encoding.UTF8));
                    if (cache != null && MapText(cache, "stamp") == stamp && MapText(cache, "sha256").Length == 64)
                        return MapText(cache, "sha256");
                }
            }
            catch { }

            string sha;
            using (var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite, 1 << 20))
            using (var hash = SHA256.Create())
                sha = BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();

            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(cachePath));
                var payload = new Dictionary<string, object> { { "stamp", stamp }, { "sha256", sha } };
                MomoStorage.WriteTextAtomic(cachePath, new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(payload), new UTF8Encoding(false));
            }
            catch { }
            return sha;
        }

        // 本机这个 exe 比云端发布的还新：说明跑的是还没发布的开发版，不要提示「有新版本」。
        static bool IsLocalBuildNewer(Dictionary<string, object> release)
        {
            DateTime published;
            if (!DateTime.TryParse(MapText(release, "publishedAt"), CultureInfo.InvariantCulture,
                DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out published)) return false;
            string path = CurrentExePath();
            if (String.IsNullOrWhiteSpace(path)) return false;
            try { return File.GetLastWriteTimeUtc(path) > published.AddMinutes(2); }
            catch { return false; }
        }

        string ReadPetUpdateNotice()
        {
            try
            {
                if (!File.Exists(PetUpdateStatePath)) return "";
                var state = new System.Web.Script.Serialization.JavaScriptSerializer()
                    .Deserialize<Dictionary<string, object>>(File.ReadAllText(PetUpdateStatePath, Encoding.UTF8));
                return MapText(state, "notified");
            }
            catch { return ""; }
        }

        void RememberPetUpdateNotice(string token)
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(PetUpdateStatePath));
                var state = new Dictionary<string, object> { { "notified", token } };
                MomoStorage.WriteTextAtomic(PetUpdateStatePath, new System.Web.Script.Serialization.JavaScriptSerializer().Serialize(state), new UTF8Encoding(false));
            }
            catch { }
        }

        void OfferPetUpdate(string version, string notes, string sha256, string blobKey)
        {
            petUpdatePrompted = true;
            petUpdateVersion = version;
            petUpdateSha = sha256;
            petUpdateBlobKey = blobKey;
            RememberPetUpdateNotice(version + "|" + sha256);

            // 右键菜单里固定挂一条，冒泡错过了也不会找不到入口。
            if (pet != null && pet.ContextMenu != null)
            {
                if (petUpdateMenu == null)
                {
                    petUpdateMenu = new MenuItem { Header = "更新到 " + version };
                    petUpdateMenu.Click += delegate { DownloadPetUpdate(); };
                    pet.ContextMenu.Items.Insert(0, petUpdateMenu);
                    pet.ContextMenu.Items.Insert(1, new Separator());
                }
                else petUpdateMenu.Header = "更新到 " + version;
            }

            string tip = String.IsNullOrWhiteSpace(notes) ? "" : "（" + ShortLine(notes) + "）";
            React("有新版本 " + version + " 啦" + tip + "，右键我可以更新～", true);
        }

        static string ShortLine(string text)
        {
            string line = (text ?? "").Replace("\r", "").Trim();
            int cut = line.IndexOf('\n');
            if (cut >= 0) line = line.Substring(0, cut).Trim();
            return line.Length > 24 ? line.Substring(0, 24) + "…" : line;
        }

        void DownloadPetUpdate()
        {
            if (petUpdateDownloading || String.IsNullOrWhiteSpace(petUpdateVersion)) return;
            petUpdateDownloading = true;
            string version = petUpdateVersion;
            string blobKey = petUpdateBlobKey;
            string sha = petUpdateSha;
            React("正在下载新版本，稍等一下…", false);
            ThreadPool.QueueUserWorkItem(delegate
            {
                string failure = null;
                string saved = null;
                try { saved = SavePetUpdatePackage(version, blobKey, sha); }
                catch (Exception error) { failure = error.Message; }
                string done = saved;
                string broken = failure;
                UiPost(delegate
                {
                    petUpdateDownloading = false;
                    if (broken != null)
                    {
                        React("新版本没下载下来…", false);
                        MessageBox.Show("下载新版本失败：" + broken, "博道咪", MessageBoxButton.OK, MessageBoxImage.Warning);
                        return;
                    }
                    React("新版本下载好啦～", true);
                    bool pointed = false;
                    try { pointed = PointShortcutAt(done); } catch { }
                    try { Process.Start("explorer.exe", "/select,\"" + done + "\""); }
                    catch { }
                    MessageBox.Show("新版本 " + version + " 已下载到：\n" + done +
                        "\n\n" + (pointed
                            ? "桌面上的「博道咪」快捷方式已经改成打开这个新版本，关掉我现在这个窗口，双击桌面图标就是新版。"
                            : "关掉博道咪，用这个文件替换掉旧的就完成更新了。"), "博道咪 更新",
                        MessageBoxButton.OK, MessageBoxImage.Information);
                });
            });
        }

        string SavePetUpdatePackage(string version, string blobKey, string expectSha)
        {
            string server = MomoServer();
            if (String.IsNullOrWhiteSpace(server)) throw new InvalidOperationException("本机账号服务还没准备好");
            if (String.IsNullOrWhiteSpace(blobKey)) blobKey = "blobs/releases/momopet-" + version + ".exe";
            string url = server + "/api/studio/blobs/one?key=" + Uri.EscapeDataString(blobKey);

            string target = PetUpdateTargetPath(version);
            string temporary = target + ".part";

            Exception last = null;
            for (int attempt = 1; attempt <= 3; attempt++)
            {
                try
                {
                    DownloadPetUpdateOnce(url, temporary);
                    last = null;
                    break;
                }
                catch (Exception error)
                {
                    last = error;
                    if (attempt < 3)
                    {
                        int next = attempt;
                        UiPost(delegate { React("下载中断，正在重试（" + next + "/2）…", false); });
                        Thread.Sleep(attempt * 2000);
                    }
                }
            }
            if (last != null)
            {
                try { if (File.Exists(temporary)) File.Delete(temporary); } catch { }
                throw last;
            }

            if (!String.IsNullOrWhiteSpace(expectSha))
            {
                string actual;
                using (var stream = new FileStream(temporary, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 20))
                using (var hash = SHA256.Create())
                    actual = BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
                if (!String.Equals(actual, expectSha, StringComparison.OrdinalIgnoreCase))
                {
                    try { File.Delete(temporary); } catch { }
                    throw new InvalidOperationException("安装包校验不通过，请让对方重新发布一次");
                }
            }

            try { if (File.Exists(target)) File.Delete(target); } catch { }
            File.Move(temporary, target);
            return target;
        }

        // 单次下载：等响应头从 20 秒放宽到 3 分钟（服务端要先把包从 OSS 取回来）。
        // 断点续传用 Range：失败重试时从 .part 已有长度接着下，不再从 0 重来。
        void DownloadPetUpdateOnce(string url, string temporary)
        {
            long have = 0;
            try { if (File.Exists(temporary)) have = new FileInfo(temporary).Length; } catch { have = 0; }

            var request = (HttpWebRequest)WebRequest.Create(url);
            request.Proxy = null;
            request.Method = "GET";
            request.Timeout = 180000;
            request.ReadWriteTimeout = 180000;
            request.KeepAlive = false;
            if (have > 0) request.AddRange(have);
            if (!String.IsNullOrWhiteSpace(momoToken)) request.Headers[HttpRequestHeader.Authorization] = "Bearer " + momoToken;

            using (var response = (HttpWebResponse)request.GetResponse())
            using (var input = response.GetResponseStream())
            {
                bool append = have > 0 && response.StatusCode == HttpStatusCode.PartialContent;
                long total;
                if (append)
                {
                    string contentRange = response.Headers["Content-Range"] ?? "";
                    int slash = contentRange.LastIndexOf('/');
                    long parsed;
                    if (slash >= 0 && Int64.TryParse(contentRange.Substring(slash + 1).Trim(), out parsed)) total = parsed;
                    else total = have + response.ContentLength;
                }
                else
                {
                    have = 0;
                    total = response.ContentLength;
                }

                using (var output = new FileStream(temporary, append ? FileMode.Append : FileMode.Create, FileAccess.Write, FileShare.None, 1 << 20))
                {
                    byte[] buffer = new byte[1 << 20];
                    long read = have;
                    int lastStep = -1;
                    int count;
                    while (input != null && (count = input.Read(buffer, 0, buffer.Length)) > 0)
                    {
                        output.Write(buffer, 0, count);
                        read += count;
                        if (total <= 0) continue;
                        int percent = (int)(read * 100 / total);
                        if (percent / 10 == lastStep) continue;
                        lastStep = percent / 10;
                        int shown = percent;
                        UiPost(delegate { React("正在下载新版本 " + shown + "%…", false); });
                    }
                    if (total > 0 && read < total)
                        throw new IOException("下载不完整（" + read + " / " + total + " 字节）");
                }
            }
        }

        string PetUpdateTargetPath(string version)
        {
            string name = "博道咪-" + SafeVersion(version) + ".exe";
            string exe = CurrentExePath();
            string folder = String.IsNullOrWhiteSpace(exe) ? null : Path.GetDirectoryName(exe);
            if (!String.IsNullOrWhiteSpace(folder) && CanWrite(folder)) return Path.Combine(folder, name);
            string fallback = Path.Combine(dataDir, "update");
            Directory.CreateDirectory(fallback);
            return Path.Combine(fallback, name);
        }

        static string SafeVersion(string version)
        {
            string clean = "";
            foreach (char c in version ?? "")
                if (Char.IsLetterOrDigit(c) || c == '.' || c == '_' || c == '-') clean += c;
            return String.IsNullOrWhiteSpace(clean) ? "new" : clean;
        }

        static bool CanWrite(string folder)
        {
            try
            {
                string probe = Path.Combine(folder, ".momo-write-" + Guid.NewGuid().ToString("N") + ".tmp");
                using (new FileStream(probe, FileMode.CreateNew, FileAccess.Write, FileShare.None, 1, FileOptions.DeleteOnClose)) { }
                return true;
            }
            catch { return false; }
        }
    
    
        // ── 桌面快捷方式：首次运行自动建好，之后永远指向最新的 exe ──
        // 更新下来的新版本文件名跟旧的不一样（博道咪-1.0.2.exe 这种），所以不能只建一次：
        // 每次启动都校验一遍，发现目标失效、或比正在跑的这个旧，就改指向当前 exe。
        // 这样同事桌面上那个图标永远是打开最新版。
        void EnsureDesktopShortcutSoon()
        {
            ThreadPool.QueueUserWorkItem(delegate
            {
                Thread.Sleep(6000); // 等主窗口和托盘先起来，别跟启动抢磁盘
                try { EnsureDesktopShortcut(); } catch { }
            });
        }

        void EnsureDesktopShortcut()
        {
            string exe = CurrentExePath();
            if (String.IsNullOrWhiteSpace(exe)) return;
            try { if (!File.Exists(exe)) return; } catch { return; }
            string lnk = DesktopShortcutPath();
            if (String.IsNullOrWhiteSpace(lnk)) return;

            bool existed;
            try { existed = File.Exists(lnk); } catch { existed = false; }
            if (!ShortcutNeedsUpdate(lnk, ReadShortcutTarget(lnk), exe)) return;
            if (!WriteShortcut(lnk, exe)) return;
            // 只在「第一次建出来」时说一声，之后静默维护，不打扰使用。
            if (!existed) React("桌面上放好我的快捷方式啦，双击就能打开～", true);
        }

        bool ShortcutNeedsUpdate(string lnk, string current, string exe)
        {
            try { if (!File.Exists(lnk)) return true; } catch { return true; }
            if (String.IsNullOrWhiteSpace(current)) return true;
            if (String.Equals(current, exe, StringComparison.OrdinalIgnoreCase)) return false;
            try { if (!File.Exists(current)) return true; } catch { return true; }
            try
            {
                // 只有「正在跑的这个」比快捷方式里那个新才改指向，
                // 免得用户手滑点开旧版，把快捷方式又改回旧版。
                return File.GetLastWriteTimeUtc(exe) > File.GetLastWriteTimeUtc(current).AddSeconds(30);
            }
            catch { return false; }
        }

        // 更新包落地后，直接把桌面图标指到新文件上：关掉旧版再双击就是新版。
        bool PointShortcutAt(string exe)
        {
            if (String.IsNullOrWhiteSpace(exe)) return false;
            try { if (!File.Exists(exe)) return false; } catch { return false; }
            string lnk = DesktopShortcutPath();
            if (String.IsNullOrWhiteSpace(lnk)) return false;
            if (String.Equals(ReadShortcutTarget(lnk), exe, StringComparison.OrdinalIgnoreCase)) return true;
            return WriteShortcut(lnk, exe);
        }

        static string DesktopShortcutPath()
        {
            try
            {
                // DesktopDirectory 会跟着 OneDrive / 企业策略重定向，比硬拼 %USERPROFILE%\Desktop 靠谱。
                string desktop = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                if (String.IsNullOrWhiteSpace(desktop)) return null;
                return Path.Combine(desktop, "博道咪.lnk");
            }
            catch { return null; }
        }

        static string ReadShortcutTarget(string lnkPath)
        {
            try
            {
                if (String.IsNullOrWhiteSpace(lnkPath) || !File.Exists(lnkPath)) return "";
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return "";
                object shell = Activator.CreateInstance(shellType);
                object link = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
                if (link == null) return "";
                object target = link.GetType().InvokeMember("TargetPath", BindingFlags.GetProperty, null, link, null);
                string text = Convert.ToString(target, CultureInfo.InvariantCulture);
                return text == null ? "" : text.Trim();
            }
            catch { return ""; }
        }

        static bool WriteShortcut(string lnkPath, string exe)
        {
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return false;
                object shell = Activator.CreateInstance(shellType);
                object link = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
                if (link == null) return false;
                Type linkType = link.GetType();
                SetShortcutValue(linkType, link, "TargetPath", exe);
                SetShortcutValue(linkType, link, "WorkingDirectory", Path.GetDirectoryName(exe));
                SetShortcutValue(linkType, link, "IconLocation", exe + ",0");
                SetShortcutValue(linkType, link, "Description", "博道咪 · 博道电商助手");
                linkType.InvokeMember("Save", BindingFlags.InvokeMethod, null, link, null);
                return true;
            }
            catch { return false; }
        }

        static void SetShortcutValue(Type linkType, object link, string name, string value)
        {
            if (String.IsNullOrWhiteSpace(value)) return;
            linkType.InvokeMember(name, BindingFlags.SetProperty, null, link, new object[] { value });
        }
    }
}
