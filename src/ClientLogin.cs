using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace MomoPetApp
{
    // The client and every module share the existing account files and server API.
    public static class ClientAccountStore
    {
        // 服务地址由本机账号后端在运行时给出，不再内置任何云端函数计算域名。
        static string StatePath { get { return Path.Combine(MomoPaths.DataDir(),"momo-account.json"); } }
        static string TokenPath { get { return Path.Combine(MomoPaths.DataDir(),"momo-account-token.dat"); } }
        static byte[] Entropy { get { return Encoding.UTF8.GetBytes("MomoPet.Account.Token.v1"); } }
        public static MomoAccountState Load(out string token)
        {
            token=null;MomoAccountState account=null;
            try { if(File.Exists(StatePath))account=new JavaScriptSerializer().Deserialize<MomoAccountState>(File.ReadAllText(StatePath,Encoding.UTF8)); } catch { }
            if(account==null)account=new MomoAccountState();
            if(String.IsNullOrWhiteSpace(account.ServerBase))account.ServerBase=MomoBackend.BaseUrl;
            if(String.IsNullOrWhiteSpace(account.SkinId))account.SkinId="default";
            try { if(account.RememberSession!=false&&File.Exists(TokenPath))token=Encoding.UTF8.GetString(ProtectedData.Unprotect(File.ReadAllBytes(TokenPath),Entropy,DataProtectionScope.CurrentUser)); } catch { }
            return account;
        }
        public static void Save(MomoAccountState account,string token)
        {
            Directory.CreateDirectory(MomoPaths.DataDir());
            MomoStorage.WriteTextAtomic(StatePath,new JavaScriptSerializer().Serialize(account),new UTF8Encoding(false));
            if(account.RememberSession!=false&&!String.IsNullOrWhiteSpace(token)) {
                byte[] bytes=Encoding.UTF8.GetBytes(token);
                try { MomoStorage.WriteBytesAtomic(TokenPath,ProtectedData.Protect(bytes,Entropy,DataProtectionScope.CurrentUser)); }
                finally { Array.Clear(bytes,0,bytes.Length); }
            } else ClearToken();
        }
        public static void ClearToken()
        {
            foreach(string path in new[]{TokenPath,TokenPath+".bak"})if(File.Exists(path))File.Delete(path);
        }
    }

    public sealed class ClientAuthResult
    {
        public MomoAccountState Account;
        public string Token;
    }

    public static class ClientAuthentication
    {
        public static ClientAuthResult Authenticate(MomoAccountState previous,string token,string username,string password,string nickname,bool register,bool resume)
        {
            // 端口每次启动可能不同，地址必须现取，不能沿用上次存下的旧地址。
            string server=MomoBackend.EnsureStarted(AppDomain.CurrentDomain.BaseDirectory).TrimEnd('/');
            var request=(HttpWebRequest)WebRequest.Create(server+(resume?"/api/momo/auth/me":register?"/api/momo/auth/register":"/api/momo/auth/login"));
            request.Method=resume?"GET":"POST";request.Timeout=15000;request.ReadWriteTimeout=15000;request.Proxy=null;
            request.Accept="application/json";request.ContentType="application/json; charset=utf-8";
            var serializer=new JavaScriptSerializer();
            if(resume)request.Headers[HttpRequestHeader.Authorization]="Bearer "+token;
            else {
                var body=new Dictionary<string,object>{{"username",username},{"password",password},{"skinId",previous.SkinId??"default"}};
                if(register)body["nickname"]=nickname;
                byte[] bytes=Encoding.UTF8.GetBytes(serializer.Serialize(body));
                try { request.ContentLength=bytes.Length;using(var output=request.GetRequestStream())output.Write(bytes,0,bytes.Length); }
                finally { Array.Clear(bytes,0,bytes.Length); }
            }
            using(var response=request.GetResponse())using(var reader=new StreamReader(response.GetResponseStream(),Encoding.UTF8)) {
                var value=serializer.Deserialize<Dictionary<string,object>>(reader.ReadToEnd());
                var member=value!=null&&value.ContainsKey("member")?value["member"] as Dictionary<string,object>:null;
                string session=resume?token:Value(value,"token");
                if(member==null||String.IsNullOrWhiteSpace(Value(member,"id"))||String.IsNullOrWhiteSpace(session))throw new InvalidDataException("登录服务返回不完整，请重试。");
                return new ClientAuthResult{Token=session,Account=new MomoAccountState{ServerBase=server,MemberId=Value(member,"id"),Username=Value(member,"username"),Nickname=Value(member,"nickname"),Avatar=Value(member,"avatar"),SkinId=previous.SkinId??"default",RememberSession=previous.RememberSession}};
            }
        }
        static string Value(Dictionary<string,object> data,string key){return data!=null&&data.ContainsKey(key)?Convert.ToString(data[key]):null;}
        public static string ErrorMessage(Exception error)
        {
            var web=error as WebException;
            if(web!=null) {
                try { using(var response=web.Response)using(var reader=new StreamReader(response.GetResponseStream(),Encoding.UTF8)) {
                    var data=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(reader.ReadToEnd());
                    string message=Value(data,"error");if(!String.IsNullOrWhiteSpace(message))return message;
                } } catch { }
                return "暂时连接不上，请检查网络后重试。";
            }
            return error is InvalidDataException?error.Message:"登录暂未完成，请重试。";
        }
        public static bool SessionExpired(Exception error)
        {
            var web=error as WebException;var response=web==null?null:web.Response as HttpWebResponse;
            return response!=null&&(response.StatusCode==HttpStatusCode.Unauthorized||response.StatusCode==HttpStatusCode.Forbidden||response.StatusCode==HttpStatusCode.NotFound);
        }
    }

    public sealed class ClientLoginWindow : Window
    {
        Grid layout;
        TextBox username,nickname;
        PasswordBox password;
        CheckBox remember;
        Button submit,modeButton,passwordButton;
        TextBlock status,heading,intro,savedName;
        FrameworkElement passwordField,nicknameField,savedCard,hero;
        ProgressBar progress;
        MomoAccountState account;string token;
        bool registration,resume,busy,closed;
        StreetLoginController street;
        bool streetDisabled;
        string carryUser="",carryNick="",carryPass="",carryStatus="";
        bool carryRemember=true;
        bool stageMode,stageExit;
        DispatcherTimer stageTimer;
        Rect stageExpanded=Rect.Empty;
        const double StageCompactWidth=340,StageCompactHeight=220;
        public event Action<ClientAuthResult> Authenticated;
        public event Action CredentialsChanged;

        public ClientLoginWindow()
        {
            account=ClientAccountStore.Load(out token);
            resume=!String.IsNullOrWhiteSpace(token)&&!String.IsNullOrWhiteSpace(account.MemberId);
            carryUser=account.Username??"";carryRemember=account.RememberSession!=false;
            Title="博道咪 · 登录";Width=940;Height=640;MinWidth=480;MinHeight=540;
            using(var icon=typeof(ClientLoginWindow).Assembly.GetManifestResourceStream("momopet.ico"))if(icon!=null)Icon=BitmapFrame.Create(icon,BitmapCreateOptions.None,BitmapCacheOption.OnLoad);
            WindowStartupLocation=WindowStartupLocation.CenterScreen;WindowStyle=WindowStyle.None;
            ResizeMode=ResizeMode.CanResize;FontFamily=new FontFamily("Microsoft YaHei UI");
            System.Windows.Shell.WindowChrome.SetWindowChrome(this,new System.Windows.Shell.WindowChrome{CaptionHeight=0,ResizeBorderThickness=new Thickness(6),CornerRadius=new CornerRadius(20),GlassFrameThickness=new Thickness(0)});
            TextSelection.Install();
            BuildLoginUi(false);
            SizeChanged+=delegate{ApplyResponsive();};
            Closed+=delegate{closed=true;Ui.SkinChanged-=OnSkinChanged;if(stageTimer!=null){stageTimer.Stop();stageTimer=null;}DisposeStreet();};
            // 常驻底座态下关闭按钮只收起，不结束小猫和功能窗口。
            Closing+=delegate(object s,System.ComponentModel.CancelEventArgs e){
                if(stageMode&&!stageExit){e.Cancel=true;Hide();}
            };
            Loaded+=delegate{
                if(street!=null){street.Begin();street.Focus();}
                else if(submit==null){}
                else if(resume)submit.Focus();
                else if(String.IsNullOrWhiteSpace(username.Text))username.Focus();
                else password.Focus();
            };
            MaxHeight=SystemParameters.WorkArea.Height;MaxWidth=SystemParameters.WorkArea.Width;
            Width=Math.Min(Width,MaxWidth);Height=Math.Min(Height,MaxHeight);
            Ui.SkinChanged+=OnSkinChanged;
        }

        // 换肤时按当前皮肤重建登录界面；输入内容、登录状态和提示文字都会保留。
        void BuildLoginUi(bool restore)
        {
            if(street!=null)
            {
                // 从街景页切回 WPF：先把网页里已经输入的内容读回来再重建。
                StreetLoginController old=street;
                old.ReadValues(delegate(StreetLoginInput input){
                    Dispatcher.BeginInvoke(new Action(delegate{
                        if(closed)return;
                        if(input!=null)
                        {
                            carryUser=input.User??"";carryNick=input.Nick??"";carryPass=input.Pass??"";
                            carryRemember=input.Remember;registration=input.Registration;
                        }
                        street=null;try{old.Dispose();}catch{}
                        BuildLoginUi(true);
                    }));
                });
                return;
            }
            if(restore&&username!=null)
            {
                carryUser=username.Text;carryNick=nickname.Text;carryPass=password.Password;carryRemember=remember.IsChecked==true;
            }
            if(restore&&status!=null)carryStatus=status.Text??"";
            // 默认是原来的橙色登录页；“街景皮肤”整窗换成 WebView2 街景页。
            if(Ui.CurrentSkin==Ui.UiSkin.Warm)
            {
                if(TryBuildStreet())return;
                BuildClassicUi();
                SetStatus(streetDisabled?"街景皮肤暂时不可用，已切回经典登录页。":"街景皮肤加载失败，已切回经典登录页。");
                return;
            }
            BuildClassicUi();
        }

        // 原来的橙色登录页（默认皮肤），结构与功能保持原样。
        void BuildClassicUi()
        {
            Background=new SolidColorBrush(Color.FromRgb(255,253,249));
            layout=(Grid)XamlReader.Parse(LayoutXamlFor(Ui.CurrentSkin));Content=layout;
            username=(TextBox)layout.FindName("Username");password=(PasswordBox)layout.FindName("Password");nickname=(TextBox)layout.FindName("Nickname");
            remember=(CheckBox)layout.FindName("Remember");submit=(Button)layout.FindName("Submit");modeButton=(Button)layout.FindName("Mode");passwordButton=(Button)layout.FindName("UsePassword");
            // 输入框右键保留复制/粘贴，同时带“界面皮肤”，登录页任意位置都能切换。
            username.ContextMenu=FieldMenu(username);nickname.ContextMenu=FieldMenu(nickname);password.ContextMenu=FieldMenu(password);
            status=(TextBlock)layout.FindName("Status");heading=(TextBlock)layout.FindName("Heading");intro=(TextBlock)layout.FindName("Intro");savedName=(TextBlock)layout.FindName("SavedName");
            passwordField=(FrameworkElement)layout.FindName("PasswordField");nicknameField=(FrameworkElement)layout.FindName("NicknameField");savedCard=(FrameworkElement)layout.FindName("SavedCard");hero=(FrameworkElement)layout.FindName("Hero");progress=(ProgressBar)layout.FindName("Progress");
            username.Text=carryUser;nickname.Text=carryNick;password.Password=carryPass;remember.IsChecked=carryRemember;
            ((Image)layout.FindName("Cat")).Source=EmbeddedRuntime.LoadBitmap(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"assets","normalized","skins","red-collar-calico.png"),"assets.normalized.skins.red-collar-calico.png",512);
            ((Button)layout.FindName("Close")).Click+=delegate{Close();};
            ((Button)layout.FindName("Minimize")).Click+=delegate{WindowState=WindowState.Minimized;};
            ((FrameworkElement)layout.FindName("DragArea")).MouseLeftButtonDown+=delegate{try{DragMove();}catch{}};
            submit.Click+=delegate{Submit();};
            modeButton.Click+=delegate{registration=!registration;resume=false;password.Clear();carryPass="";carryStatus="";SetStatus("");RefreshMode();};
            passwordButton.Click+=delegate{resume=false;password.Clear();carryPass="";carryStatus="";SetStatus("");RefreshMode();password.Focus();};
            ((Button)layout.FindName("ResetKey")).Click+=delegate{ResetCredentials();};
            layout.ContextMenu=Ui.CreateSkinMenu("经典（原橙色）","街景皮肤");
            RefreshMode();
            if(IsLoaded)ApplyResponsive();
            if(busy)SetBusy(true,carryStatus);else status.Text=carryStatus;
        }

        // 街景皮肤出问题时留一条本机日志，方便定位是运行库缺失还是页面加载失败。
        static void StreetLog(string scope,string message)
        {
            try
            {
                string dir=MomoPaths.DataDir();Directory.CreateDirectory(dir);
                File.AppendAllText(Path.Combine(dir,"ui-errors.log"),DateTime.Now.ToString("o")+"\t[street:"+scope+"]\t"+(message??"")+Environment.NewLine);
            }
            catch { }
        }

        // 街景皮肤：整个登录窗口换成随包携带的 WebView2 街景页。
        bool TryBuildStreet()
        {
            if(streetDisabled)return false;
            StreetLoginController ctrl=null;
            try
            {
                StreetLoginRuntime.Ensure();
                ctrl=new StreetLoginController(this);
                ctrl.Submitted+=delegate(StreetLoginInput input){StreetSubmit(input);};
                ctrl.MinimizeRequested+=delegate{WindowState=WindowState.Minimized;};
                ctrl.MaximizeRequested+=delegate{WindowState=WindowState==WindowState.Maximized?WindowState.Normal:WindowState.Maximized;};
                ctrl.CloseRequested+=delegate{Close();};
                ctrl.MenuRequested+=delegate{ShowStreetMenu();};
                ctrl.Failed+=delegate(string message){OnStreetFailed(message);};
                street=ctrl;
                layout=null;username=null;nickname=null;password=null;remember=null;submit=null;modeButton=null;passwordButton=null;
                status=null;heading=null;intro=null;savedName=null;passwordField=null;nicknameField=null;savedCard=null;hero=null;progress=null;
                Background=new SolidColorBrush(Color.FromRgb(23,19,16));
                Content=ctrl.View;
                ctrl.Prepare(carryUser,carryNick,carryPass,carryRemember,resume,registration,ResumeName(),busy,carryStatus);
                if(IsLoaded)ctrl.Begin();
                return true;
            }
            catch(Exception error)
            {
                StreetLog("build",error.ToString());
                street=null;
                if(ctrl!=null){try{ctrl.Dispose();}catch{}}
                return false;
            }
        }

        string ResumeName()
        {
            return String.IsNullOrWhiteSpace(account.Nickname)?(account.Username??""):account.Nickname;
        }

        void ApplyResponsive()
        {
            if(layout==null||hero==null)return;
            bool compact=ActualWidth<780;hero.Visibility=compact?Visibility.Collapsed:Visibility.Visible;layout.ColumnDefinitions[0].Width=compact?new GridLength(0):new GridLength(1,GridUnitType.Star);layout.ColumnDefinitions[1].Width=compact?new GridLength(1,GridUnitType.Star):new GridLength(440);
        }

        void OnSkinChanged()
        {
            if(closed)return;
            if(stageMode)
            {
                // 常驻底座只有街景形态：切回经典就真正结束它，小猫继续在桌面工作。
                if(Ui.CurrentSkin!=Ui.UiSkin.Warm)CloseStage();
                return;
            }
            Dispatcher.BeginInvoke(new Action(delegate{if(closed)return;BuildLoginUi(true);}));
        }

        void OnStreetFailed(string message)
        {
            StreetLog("init",message);
            Dispatcher.BeginInvoke(new Action(delegate{
                if(closed)return;
                streetDisabled=true;
                DisposeStreet();
                BuildClassicUi();
                SetStatus("街景皮肤加载失败，已临时切回经典登录页。"+(String.IsNullOrEmpty(message)?"":"（"+message+"）"));
            }));
        }

        void DisposeStreet()
        {
            if(street==null)return;
            StreetLoginController old=street;street=null;
            try{old.Dispose();}catch{}
        }

        // ---------- 登录成功后：街景窗转为常驻桌面底座 ----------
        public bool StageMode{get{return stageMode;}}

        // 登录成功后是否能转为常驻底座：只有街景皮肤、且街景控件还在时才行。
        public bool CanEnterStage{get{return !closed&&street!=null&&Ui.CurrentSkin==Ui.UiSkin.Warm;}}

        // 登录成功后不关窗，而是淡出登录卡片，保留街景作为桌面陪伴底座。
        public void BeginStageMode()
        {
            if(street==null||stageMode||closed)return;
            stageMode=true;
            StageLog.Write("BeginStageMode");
            StreetStageConfig.Load();
            Title="博道咪 · 街景陪伴";
            Topmost=false;
            MinWidth=300;MinHeight=200;
            stageExpanded=new Rect(Left,Top,Width,Height);
            street.StageCollapseRequested+=ToggleStageCompact;
            street.StageAutoCompactRequested+=ToggleStageAutoCompact;
            street.StageOpenRequested+=OpenStageEntry;
            street.StageRefreshRequested+=delegate{PushHub();};
            street.EnterStageMode(StreetStageConfig.Collapsed,StreetStageConfig.AutoCompact);
            PushHub();
            // 首帧偶发未生效时补一次，确保一定进入陪伴形态。
            Dispatcher.BeginInvoke(new Action(delegate{
                if(!stageMode||closed||street==null)return;
                street.EnterStageMode(StreetStageConfig.Collapsed,StreetStageConfig.AutoCompact);
                PushHub();
            }),DispatcherPriority.Background);
            var probe=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(900)};
            probe.Tick+=delegate{probe.Stop();if(street!=null){street.LogStageDebug();PushHub();}};
            probe.Start();
            stageTimer=new DispatcherTimer{Interval=TimeSpan.FromSeconds(60)};
            stageTimer.Tick+=delegate{if(IsVisible)PushHub();};
            stageTimer.Start();
            if(StreetStageConfig.Collapsed)
                Dispatcher.BeginInvoke(new Action(delegate{ApplyStageCompact(true);}));
            else if(StreetStageConfig.AutoCompact)
            {
                var autoTimer=new DispatcherTimer{Interval=TimeSpan.FromSeconds(1.8)};
                autoTimer.Tick+=delegate{autoTimer.Stop();if(stageMode&&!closed&&!StreetStageConfig.Collapsed&&StreetStageConfig.AutoCompact)ApplyStageCompact(true);};
                autoTimer.Start();
            }
        }

        // “今日面板”数据：直接读小猫现有的待办与中转袋，不改动任何业务逻辑。
        static readonly JavaScriptSerializer stageJson=new JavaScriptSerializer();
        static readonly Dictionary<string,string[]> StageEntries=new Dictionary<string,string[]>
        {
            {"worklog",new[]{"TogglePanel",null,"📝","工作记录"}},
            {"stash",new[]{"ToggleStashPanel",null,"📦","中转袋"}},
            {"compliance",new[]{"OpenComplianceReview",null,"🛡","合规审核"}},
            {"aipocket",new[]{"OpenAiPocketChat","","✨","AI 口袋"}},
            {"aiapps",new[]{"OpenAiAppsPanel",null,"▦","AI 应用"}},
            {"resource",new[]{"OpenResourceCenterPanel",null,"◇","资源中心"}},
            {"market",new[]{"ToggleMarketPanel",null,"📈","大盘盯盘"}},
            {"windai",new[]{"ToggleAiSearchPanel",null,"🔎","Wind AI"}},
            {"community",new[]{"OpenCommunityPanel",null,"☕","AI 社区"}},
            {"mail",new[]{"OpenMessengerPanel",null,"💌","邮局"}},
            {"health",new[]{"OpenHealthCompanion",null,"🌿","健康陪伴"}},
            {"wardrobe",new[]{"OpenSkinWardrobe",null,"♡","小猫衣橱"}},
            {"settings",new[]{"OpenMovementSettings",null,"⚙","桌宠设置"}}
        };

        public void PushHub()
        {
            if(!stageMode||street==null||closed)return;
            try
            {
                var data=new Dictionary<string,object>();
                int hour=DateTime.Now.Hour;
                data["greet"]=hour<6?"夜深了":hour<11?"早上好":hour<14?"中午好":hour<18?"下午好":"晚上好";
                data["date"]=DateTime.Now.ToString("M月d日 dddd",new System.Globalization.CultureInfo("zh-CN"));
                data["nick"]=StageNick();
                var tasks=new List<Dictionary<string,object>>();
                int stashCount=0;
                PetController pet=StreetStage.Pet;
                if(pet!=null)
                {
                    var taskField=typeof(PetController).GetField("tasks",BindingFlags.Instance|BindingFlags.NonPublic|BindingFlags.Public);
                    var list=taskField==null?null:taskField.GetValue(pet) as List<TaskItem>;
                    if(list!=null)
                    {
                        DateTime today=DateTime.Now.Date;
                        var rows=new List<KeyValuePair<DateTime,Dictionary<string,object>>>();
                        foreach(var t in list)
                        {
                            if(t==null||t.Done||string.IsNullOrEmpty(t.Due))continue;
                            DateTime due;
                            if(!DateTime.TryParse(t.Due,out due))continue;
                            if(due.Date>today)continue;
                            var row=new Dictionary<string,object>();
                            row["time"]=due.ToString("HH:mm");
                            row["title"]=t.Title??"";
                            row["cat"]=string.IsNullOrEmpty(t.Category)?"未分类":t.Category;
                            row["overdue"]=due<DateTime.Now;
                            rows.Add(new KeyValuePair<DateTime,Dictionary<string,object>>(due,row));
                        }
                        foreach(var row in rows.OrderBy(x=>x.Key).Take(12))tasks.Add(row.Value);
                    }
                    var stashField=typeof(PetController).GetField("stashItems",BindingFlags.Instance|BindingFlags.NonPublic|BindingFlags.Public);
                    var stash=stashField==null?null:stashField.GetValue(pet) as List<StashItem>;
                    if(stash!=null)stashCount=stash.Count;
                }
                data["tasks"]=tasks;
                var entries=new List<Dictionary<string,object>>();
                foreach(var entry in StageEntries)
                {
                    var item=new Dictionary<string,object>();
                    item["key"]=entry.Key;
                    item["icon"]=entry.Value[2];
                    item["label"]=entry.Value[3];
                    item["badge"]=entry.Key=="stash"&&stashCount>0?stashCount:0;
                    entries.Add(item);
                }
                data["entries"]=entries;
                var stage=new Dictionary<string,object>();
                stage["collapsed"]=StreetStageConfig.Collapsed;
                stage["autoCompact"]=StreetStageConfig.AutoCompact;
                data["stage"]=stage;
                street.SetHub(stageJson.Serialize(data));
                StageLog.Write("PushHub tasks="+tasks.Count+" stash="+stashCount);
            }
            catch(Exception error) { StageLog.Write("PushHub failed "+error.Message); }
        }

        string StageNick()
        {
            try
            {
                PetController pet=StreetStage.Pet;
                if(pet==null)return "";
                var field=typeof(PetController).GetField("momoAccount",BindingFlags.Instance|BindingFlags.NonPublic|BindingFlags.Public);
                if(field==null)return "";
                object account=field.GetValue(pet);
                if(account==null)return "";
                var prop=account.GetType().GetProperty("Nickname");
                if(prop==null)return "";
                return Convert.ToString(prop.GetValue(account,null))??"";
            }
            catch { return ""; }
        }

        // 面板入口：只负责把原来的功能窗口叫出来。
        public void OpenStageEntry(string key)
        {
            PetController pet=StreetStage.Pet;
            if(pet==null||string.IsNullOrEmpty(key))return;
            string[] entry;
            if(!StageEntries.TryGetValue(key,out entry))return;
            try
            {
                var method=typeof(PetController).GetMethod(entry[0],BindingFlags.Instance|BindingFlags.NonPublic|BindingFlags.Public);
                if(method==null){StageLog.Write("entry method missing "+entry[0]);return;}
                method.Invoke(pet,entry[1]==null?null:new object[]{entry[1]});
                StageLog.Write("open entry "+key);
            }
            catch(Exception error) { StageLog.Write("open entry failed "+key+" "+error.Message); }
        }

        // 收起/展开：收起时缩到工作区右下角，展开时回到原来的位置与大小。
        public void ToggleStageCompact()
        {
            if(!stageMode)return;
            ApplyStageCompact(!StreetStageConfig.Collapsed);
        }

        void ToggleStageAutoCompact()
        {
            if(!stageMode)return;
            StreetStageConfig.Save(!StreetStageConfig.AutoCompact,StreetStageConfig.Collapsed);
            if(street!=null)street.UpdateStageButtons(StreetStageConfig.Collapsed,StreetStageConfig.AutoCompact);
        }

        public void ApplyStageCompact(bool compact)
        {
            if(!stageMode||closed)return;
            if(WindowState==WindowState.Maximized)WindowState=WindowState.Normal;
            if(compact)
            {
                if(!StreetStageConfig.Collapsed&&Width>StageCompactWidth+80)
                    stageExpanded=new Rect(Left,Top,Width,Height);
                Rect work=SystemParameters.WorkArea;
                Width=StageCompactWidth;Height=StageCompactHeight;
                Left=work.Right-StageCompactWidth-24;
                Top=work.Bottom-StageCompactHeight-24;
            }
            else
            {
                MinWidth=480;MinHeight=540;
                Rect target=stageExpanded.IsEmpty?new Rect(0,0,940,640):stageExpanded;
                Rect work=SystemParameters.WorkArea;
                double w=Math.Min(Math.Max(target.Width,480),work.Width);
                double h=Math.Min(Math.Max(target.Height,540),work.Height);
                double x=Math.Max(work.Left,Math.Min(target.Left,work.Right-w));
                double y=Math.Max(work.Top,Math.Min(target.Top,work.Bottom-h));
                Left=x;Top=y;Width=w;Height=h;
            }
            StreetStageConfig.Save(StreetStageConfig.AutoCompact,compact);
            if(street!=null)street.UpdateStageButtons(compact,StreetStageConfig.AutoCompact);
        }

        // 从小猫右键菜单 / 托盘重新把底座叫回来。
        public void ShowStage()
        {
            if(!stageMode){Show();return;}
            if(!IsVisible)Show();
            if(WindowState==WindowState.Minimized)WindowState=WindowState.Normal;
            Activate();
            PushHub();
        }

        public void HideStage()
        {
            if(stageMode)Hide();
            else Close();
        }

        // 真正结束常驻底座（切回经典皮肤或退出客户端时调用）。
        public void CloseStage()
        {
            if(stageMode)stageExit=true;
            Close();
        }

        // 街景页右键菜单：皮肤切换 + 原有的密钥重填入口。
        void ShowStreetMenu()
        {
            ContextMenu menu=Ui.CreateSkinMenu("经典（原橙色）","街景皮肤");
            menu.Items.Add(new Separator());
            MenuItem reset=new MenuItem{Header="重新填写阿里云密钥"};
            reset.Click+=delegate{ResetCredentials();};
            menu.Items.Add(reset);
            menu.PlacementTarget=street!=null?(UIElement)street.View:(UIElement)this;
            menu.Placement=System.Windows.Controls.Primitives.PlacementMode.MousePoint;
            menu.IsOpen=true;
        }

        static string LayoutXamlFor(Ui.UiSkin skin)
        {
            // 经典皮肤：沿用原来的浅色登录页配色，仅换色，不动结构与功能。
            string xaml=LayoutXaml;
            xaml=xaml.Replace("<Setter TargetName='B' Property='BorderBrush' Value='#BC7C52'/>","<Setter TargetName='B' Property='BorderBrush' Value='#BD7954'/>");
            xaml=xaml.Replace("TargetName='Field' Property='BorderBrush' Value='#BC7C52'","TargetName='Field' Property='BorderBrush' Value='#B8754D'");
            xaml=xaml.Replace("Background='#9C6444'","Background='#966348'");
            xaml=xaml.Replace("Background' Value='#FFFDF9'","Background' Value='White'");
            xaml=xaml.Replace("BorderBrush' Value='#DCCDBC'","BorderBrush' Value='#E9E1D9'");
            xaml=xaml.Replace("#F5E9DC","#F6EEE3");
            xaml=xaml.Replace("#C08A5C","#BF8B61");
            xaml=xaml.Replace("#EADDCB","#F3EBE1");
            return xaml;
        }

        // 输入框右键菜单：复制/粘贴等原有能力 + 界面皮肤。
        static ContextMenu FieldMenu(Control target)
        {
            ContextMenu menu=Ui.CreateSkinMenu("经典（原橙色）","街景皮肤");
            menu.Items.Insert(0,new Separator());
            menu.Items.Insert(0,new MenuItem{Header="全选",Command=ApplicationCommands.SelectAll,CommandTarget=target});
            menu.Items.Insert(0,new MenuItem{Header="粘贴",Command=ApplicationCommands.Paste,CommandTarget=target});
            menu.Items.Insert(0,new MenuItem{Header="复制",Command=ApplicationCommands.Copy,CommandTarget=target});
            menu.Items.Insert(0,new MenuItem{Header="剪切",Command=ApplicationCommands.Cut,CommandTarget=target});
            menu.Items.Insert(0,new MenuItem{Header="撤销",Command=ApplicationCommands.Undo,CommandTarget=target});
            return menu;
        }

        void RefreshMode()
        {
            if(street!=null){street.SetResume(resume,ResumeName());return;}
            if(heading==null)return;
            heading.Text=registration?"认识一下，新朋友":resume?"欢迎回来":"今天，也有博道咪陪你";
            intro.Text=registration?"创建一个账号，开启你的桌面陪伴。":resume?"你的小猫，正在等你回到桌面。":"登录后，让小猫来到你的桌面。";
            submit.Content=registration?"创建账号，遇见小猫":resume?"进入我的桌面  →":"登录，遇见小猫  →";
            modeButton.Content=registration?"已有账号？返回登录":"还没有账号？创建一个";
            passwordField.Visibility=resume?Visibility.Collapsed:Visibility.Visible;
            ((FrameworkElement)layout.FindName("UsernameField")).Visibility=resume?Visibility.Collapsed:Visibility.Visible;
            nicknameField.Visibility=registration?Visibility.Visible:Visibility.Collapsed;
            savedCard.Visibility=resume?Visibility.Visible:Visibility.Collapsed;
            passwordButton.Visibility=resume?Visibility.Visible:Visibility.Collapsed;
            savedName.Text=(String.IsNullOrWhiteSpace(account.Nickname)?account.Username:account.Nickname)+"\n@"+account.Username;
        }
        public void SetBusy(bool value,string message)
        {
            busy=value;carryStatus=message??"";
            if(street!=null){street.SetBusy(value);street.SetStatus(carryStatus);return;}
            if(submit==null)return;
            submit.IsEnabled=!value;modeButton.IsEnabled=!value;passwordButton.IsEnabled=!value;username.IsEnabled=!value;password.IsEnabled=!value;nickname.IsEnabled=!value;remember.IsEnabled=!value;
            progress.Visibility=value?Visibility.Visible:Visibility.Hidden;status.Text=carryStatus;
        }
        void SetStatus(string message)
        {
            carryStatus=message??"";
            if(street!=null){street.SetStatus(carryStatus);return;}
            if(status!=null)status.Text=carryStatus;
        }
        // 缺密钥时就地弹一次设置窗口；取消则留在登录页。
        bool EnsureCredentials()
        {
            var setup=new AliyunSetupWindow("登录前需要先填一次阿里云访问密钥，之后就不再询问。");
            bool? done=setup.ShowDialog();
            if(done==true&&MomoBackend.IsConfigured)return true;
            SetStatus("需要先填写阿里云访问密钥才能连接账号服务。");
            return false;
        }
        // 密钥被删除或轮换后，在这里就地重填一次；保存后立刻用新密钥重启本地账号服务。
        void ResetCredentials()
        {
            if(busy)return;
            var setup=new AliyunSetupWindow("重新填写阿里云访问密钥，保存后会立刻用新密钥重新连接云端。");
            bool? done=setup.ShowDialog();
            if(done!=true||!MomoBackend.IsConfigured)return;
            MomoBackend.Stop();
            SetStatus("密钥已更新，正在重新连接…");
            if(CredentialsChanged!=null)CredentialsChanged();
        }
        void Submit()
        {
            if(busy||closed)return;
            // 没有密钥就先让使用者填一次（DPAPI 加密存本机），填完再继续登录。
            if(!MomoBackend.IsConfigured&&!EnsureCredentials())return;
            string user=username.Text.Trim(),pass=password.Password,nick=nickname.Text.Trim();
            if(!resume&&(String.IsNullOrWhiteSpace(user)||String.IsNullOrEmpty(pass))){SetStatus("请填写账号和密码。");return;}
            if(registration&&String.IsNullOrWhiteSpace(nick)){SetStatus("给自己取个昵称吧。");nickname.Focus();return;}
            bool isResume=resume,isRegistration=registration;
            carryUser=user;carryNick=nick;carryPass=pass;carryRemember=remember.IsChecked==true;
            account.RememberSession=carryRemember;
            SetBusy(true,isResume?"正在确认登录状态…":"正在连接你的桌面…");
            BeginAuth(user,pass,nick,isRegistration,isResume);
        }
        // 街景页提交：与经典登录页共用同一套校验与认证流程。
        void StreetSubmit(StreetLoginInput input)
        {
            if(busy||closed||input==null)return;
            if(!MomoBackend.IsConfigured&&!EnsureCredentials())return;
            string user=(input.User??"").Trim(),pass=input.Pass??"",nick=(input.Nick??"").Trim();
            bool isRegistration=input.Registration;
            bool isResume=resume&&!isRegistration&&String.IsNullOrEmpty(pass);
            if(!isResume&&(String.IsNullOrWhiteSpace(user)||String.IsNullOrEmpty(pass))){SetStatus("请填写账号和密码。");return;}
            if(isRegistration&&String.IsNullOrWhiteSpace(nick)){SetStatus("给自己取个昵称吧。");return;}
            registration=isRegistration;
            carryUser=user;carryNick=nick;carryPass=pass;carryRemember=input.Remember;
            account.RememberSession=input.Remember;
            SetBusy(true,isResume?"正在确认登录状态…":"正在连接你的桌面…");
            BeginAuth(user,pass,nick,isRegistration,isResume);
        }
        void BeginAuth(string user,string pass,string nick,bool isRegistration,bool isResume)
        {
            Task.Factory.StartNew(delegate{
                ClientAuthResult result=null;string error=null;bool expired=false;
                try { result=ClientAuthentication.Authenticate(account,token,user,pass,nick,isRegistration,isResume); }
                catch(Exception ex){expired=isResume&&ClientAuthentication.SessionExpired(ex);error=ClientAuthentication.ErrorMessage(ex);}
                finally { pass=null; }
                if(Dispatcher.HasShutdownStarted)return;
                Dispatcher.BeginInvoke(new Action(delegate{
                    if(closed)return;
                    if(result==null)
                    {
                        if(expired)
                        {
                            token=null;resume=false;
                            try{ClientAccountStore.ClearToken();}catch{}
                            RefreshMode();error="登录状态已过期，请重新输入密码。";
                        }
                        SetBusy(false,error);return;
                    }
                    try { ClientAccountStore.Save(result.Account,result.Token); }
                    catch { SetBusy(false,"无法保存登录设置，请检查本机存储空间后重试。");return; }
                    if(street!=null)street.ClearPassword();else password.Clear();
                    SetBusy(true,"登录成功，正在唤醒小猫…");
                    if(Authenticated!=null)Authenticated(result);
                }));
            });
        }

        const string LayoutXaml=@"
<Grid xmlns='http://schemas.microsoft.com/winfx/2006/xaml/presentation' xmlns:x='http://schemas.microsoft.com/winfx/2006/xaml' Background='#FFFDF9' TextElement.Foreground='#352C27' UseLayoutRounding='True'>
 <Grid.Resources>
  <Style TargetType='Button'>
   <Setter Property='Cursor' Value='Hand'/><Setter Property='FontSize' Value='13'/><Setter Property='Padding' Value='16,10'/><Setter Property='Background' Value='Transparent'/><Setter Property='Foreground' Value='#795A48'/><Setter Property='BorderBrush' Value='Transparent'/><Setter Property='BorderThickness' Value='1'/>
   <Setter Property='Template'><Setter.Value><ControlTemplate TargetType='Button'><Border x:Name='B' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}' BorderThickness='{TemplateBinding BorderThickness}' CornerRadius='12' Padding='{TemplateBinding Padding}'><ContentPresenter HorizontalAlignment='Center' VerticalAlignment='Center'/></Border><ControlTemplate.Triggers><Trigger Property='IsMouseOver' Value='True'><Setter TargetName='B' Property='Opacity' Value='0.8'/></Trigger><Trigger Property='IsKeyboardFocused' Value='True'><Setter TargetName='B' Property='BorderBrush' Value='#BC7C52'/></Trigger><Trigger Property='IsEnabled' Value='False'><Setter TargetName='B' Property='Opacity' Value='0.5'/></Trigger></ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter>
  </Style>
  <Style TargetType='TextBox'><Setter Property='FontSize' Value='14'/><Setter Property='Height' Value='46'/><Setter Property='Padding' Value='13,8'/><Setter Property='VerticalContentAlignment' Value='Center'/><Setter Property='Background' Value='#FFFDF9'/><Setter Property='BorderBrush' Value='#DCCDBC'/><Setter Property='BorderThickness' Value='1'/><Setter Property='Template'><Setter.Value><ControlTemplate TargetType='TextBox'><Border x:Name='Field' CornerRadius='10' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}' BorderThickness='{TemplateBinding BorderThickness}'><ScrollViewer x:Name='PART_ContentHost' Margin='{TemplateBinding Padding}'/></Border><ControlTemplate.Triggers><Trigger Property='IsKeyboardFocusWithin' Value='True'><Setter TargetName='Field' Property='BorderBrush' Value='#BC7C52'/></Trigger></ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter></Style>
  <Style TargetType='PasswordBox'><Setter Property='FontSize' Value='16'/><Setter Property='Height' Value='46'/><Setter Property='Padding' Value='13,8'/><Setter Property='VerticalContentAlignment' Value='Center'/><Setter Property='Background' Value='#FFFDF9'/><Setter Property='BorderBrush' Value='#DCCDBC'/><Setter Property='BorderThickness' Value='1'/><Setter Property='Template'><Setter.Value><ControlTemplate TargetType='PasswordBox'><Border x:Name='Field' CornerRadius='10' Background='{TemplateBinding Background}' BorderBrush='{TemplateBinding BorderBrush}' BorderThickness='{TemplateBinding BorderThickness}'><ScrollViewer x:Name='PART_ContentHost' Margin='{TemplateBinding Padding}'/></Border><ControlTemplate.Triggers><Trigger Property='IsKeyboardFocusWithin' Value='True'><Setter TargetName='Field' Property='BorderBrush' Value='#BC7C52'/></Trigger></ControlTemplate.Triggers></ControlTemplate></Setter.Value></Setter></Style>
 </Grid.Resources>
 <Grid.ColumnDefinitions><ColumnDefinition Width='*'/><ColumnDefinition Width='440'/></Grid.ColumnDefinitions>
 <Grid x:Name='Hero' Background='#F3E8DA' ClipToBounds='True'>
  <Grid.RowDefinitions><RowDefinition Height='Auto'/><RowDefinition Height='*'/></Grid.RowDefinitions>
  <StackPanel Orientation='Horizontal' Margin='34,32,20,0'><TextBlock Text='博道咪' FontSize='25' FontWeight='Bold'/><Border Background='#E8D9C8' CornerRadius='6' Margin='12,5,0,4' Padding='9,3'><TextBlock Text='桌面陪伴' FontSize='10' Foreground='#775E4C'/></Border></StackPanel>
  <Grid Grid.Row='1' Margin='20,16,20,0'>
   <Ellipse Width='340' Height='340' Fill='#FAF4E9' VerticalAlignment='Center'/>
   <Ellipse Width='290' Height='54' Fill='#E3D0BA' VerticalAlignment='Center' Margin='0,262,0,0'/>
   <Image x:Name='Cat' Width='280' Height='300' Stretch='Uniform' Margin='0,0,0,12'/>
   <Border Background='#FFFDFA' CornerRadius='14,14,14,3' Padding='15,10' HorizontalAlignment='Right' VerticalAlignment='Top' Margin='0,34,18,0' RenderTransformOrigin='0.5,0.5'><Border.RenderTransform><RotateTransform Angle='5'/></Border.RenderTransform><TextBlock Text='等你好久啦 ☀' FontSize='13' Foreground='#8D644A'/></Border>
   <TextBlock Text='✦' FontSize='24' Foreground='#C89E66' HorizontalAlignment='Left' VerticalAlignment='Center' Margin='22,0,0,95'/>
   <TextBlock Text='✧' FontSize='32' Foreground='#B8895E' HorizontalAlignment='Right' VerticalAlignment='Center' Margin='0,80,16,0'/>
  </Grid>
 </Grid>
 <Grid Grid.Column='1'>
  <Grid.RowDefinitions><RowDefinition Height='50'/><RowDefinition Height='*'/><RowDefinition Height='46'/></Grid.RowDefinitions>
  <Border x:Name='DragArea' Background='Transparent' Grid.Row='0' Grid.ColumnSpan='2'/>
  <StackPanel Orientation='Horizontal' HorizontalAlignment='Right' Margin='0,8,10,0'><Button x:Name='Minimize' Content='−' Width='36' Height='32' Padding='0' ToolTip='最小化'/><Button x:Name='Close' Content='×' Width='36' Height='32' Padding='0' FontSize='20' ToolTip='关闭客户端'/></StackPanel>
  <ScrollViewer Grid.Row='1' VerticalScrollBarVisibility='Auto' HorizontalScrollBarVisibility='Disabled' Padding='40,10,40,12'>
   <StackPanel VerticalAlignment='Center'>
    <TextBlock Text='YOUR LITTLE COMPANION' FontSize='10' Foreground='#A17A5E' Margin='0,0,0,14'/>
    <TextBlock x:Name='Heading' FontSize='24' FontWeight='SemiBold' TextWrapping='Wrap'/>
    <TextBlock x:Name='Intro' FontSize='12' Foreground='#8B8077' Margin='0,10,0,26' TextWrapping='Wrap'/>
    <Border x:Name='SavedCard' Background='#F5E9DC' CornerRadius='14' Padding='22' Margin='0,0,0,16'><TextBlock x:Name='SavedName' FontSize='17' LineHeight='28' TextWrapping='Wrap'/></Border>
    <StackPanel x:Name='UsernameField'><TextBlock Text='账号' FontSize='12' Margin='0,0,0,8'/><TextBox x:Name='Username' AutomationProperties.Name='账号' Margin='0,0,0,17' MaxLength='100'/></StackPanel>
    <StackPanel x:Name='NicknameField'><TextBlock Text='昵称' FontSize='12' Margin='0,0,0,8'/><TextBox x:Name='Nickname' AutomationProperties.Name='昵称' Margin='0,0,0,17' MaxLength='30'/></StackPanel>
    <StackPanel x:Name='PasswordField'><TextBlock Text='密码' FontSize='12' Margin='0,0,0,8'/><PasswordBox x:Name='Password' AutomationProperties.Name='密码' Margin='0,0,0,16' MaxLength='256'/></StackPanel>
    <CheckBox x:Name='Remember' Content='保持登录状态' FontSize='12' Foreground='#786C62' Margin='0,2,0,18' ToolTip='下次打开可直接确认进入；不保存密码。'/>
    <Button x:Name='Submit' Height='48' Background='#9C6444' Foreground='White' FontSize='14' FontWeight='SemiBold' IsDefault='True'/>
    <ProgressBar x:Name='Progress' IsIndeterminate='True' Height='3' Margin='4,7,4,0' Foreground='#C08A5C' Background='#EADDCB' Visibility='Hidden'/>
    <TextBlock x:Name='Status' FontSize='12' Foreground='#A24732' TextWrapping='Wrap' MinHeight='32' Margin='0,7,0,0' AutomationProperties.LiveSetting='Polite'/>
    <Button x:Name='UsePassword' Content='使用账号密码登录 / 切换账号' Padding='4,5'/>
    <Button x:Name='ResetKey' Content='重新填写阿里云密钥' Padding='4,5'/>
    <Button x:Name='Mode' Padding='4,9'/>
   </StackPanel>
  </ScrollViewer>
  <TextBlock Grid.Row='2' Text='博道咪' FontSize='10' Foreground='#AB9F92' HorizontalAlignment='Center' VerticalAlignment='Center'/>
 </Grid>
</Grid>";
    }

    public sealed class MomoClient
    {
        readonly Application app;
        PetController controller;ClientLoginWindow login;
        public MomoClient(Application application){app=application;}
        public void Start()
        {
            // 一个密钥都没有时，先完成首次设置，再进入登录页。
            if(!MomoBackend.IsConfigured){ShowSetup(null);return;}
            ShowLogin();
        }
        void ShowSetup(string reason)
        {
            var setup=new AliyunSetupWindow(reason);app.MainWindow=setup;
            setup.Closed+=delegate{
                if(!MomoBackend.IsConfigured){app.Shutdown();return;}
                app.MainWindow=null;ShowLogin();
            };
            setup.Show();
        }
        void ShowLogin()
        {
            login=new ClientLoginWindow();app.MainWindow=login;
            login.Closed+=delegate{if(controller==null&&StreetStage.Window==null)app.Shutdown();};
            login.Authenticated+=EnterDesktop;login.CredentialsChanged+=delegate{StartBackend();};login.Show();StartBackend();
        }
        // 登录窗口先出画面，本地账号服务在后台起来；未就绪前按钮保持禁用，避免点了没反应。
        void StartBackend()
        {
            ClientLoginWindow window=login;
            window.SetBusy(true,"正在准备账号服务…");
            Task.Factory.StartNew(delegate{
                string failure=null;
                try { MomoBackend.EnsureStarted(AppDomain.CurrentDomain.BaseDirectory); }
                catch(MomoBackendNotConfiguredException){failure="还没有填写阿里云访问密钥。";}
                catch(Exception error){failure=error.Message;}
                string message=failure;
                if(app.Dispatcher.HasShutdownStarted)return;
                app.Dispatcher.BeginInvoke(new Action(delegate{
                    if(login!=window||!window.IsVisible)return;
                    window.SetBusy(false,message==null?String.Empty:message);
                }));
            });
        }
        void EnterDesktop(ClientAuthResult session)
        {
            var gate=login;
            StageLog.Write("EnterDesktop start canEnter="+(gate!=null?gate.CanEnterStage.ToString():"null"));
            // Extract the bundled runtime while the login window stays responsive.
            Task.Factory.StartNew(delegate{
                try { EmbeddedRuntime.Initialize(MomoPaths.DataDir()); }
                catch(Exception initEx){ StageLog.Write("EmbeddedRuntime.Initialize failed "+initEx.Message); }
                if(app.Dispatcher.HasShutdownStarted)return;
                app.Dispatcher.BeginInvoke(new Action(delegate{
                    if(login!=gate||!gate.IsVisible){StageLog.Write("EnterDesktop skipped loginMatch="+(login==gate)+" visible="+(gate!=null&&gate.IsVisible));return;}
                    PetController next=null;
                    try {
                        next=new PetController(app);next.SetClientAccount(session.Account,session.Token);
                        next.SignedOut+=delegate{controller=null;CloseStage();ShowLogin();};
                        // 街景皮肤下登录窗口不关闭，而是转为常驻桌面底座；经典皮肤维持原有关窗流程。
                        bool keepStage=gate.CanEnterStage;
                        StageLog.Write("EnterDesktop keepStage="+keepStage+" ready="+(gate.CanEnterStage?"true":"false"));
                        if(keepStage){
                            StreetStage.Window=gate;
                            gate.Closed+=delegate{if(StreetStage.Window==gate)StreetStage.Window=null;};
                        }
                        next.Start();controller=next;login=null;
                        StreetStage.Pet=next;
                        if(keepStage)gate.BeginStageMode();else gate.Close();
                    } catch(Exception ex) {
                        StageLog.Write("EnterDesktop exception "+ex);
                        if(StreetStage.Window==gate)StreetStage.Window=null;
                        if(next!=null)next.StopDesktopSession(false);
                        controller=null;gate.SetBusy(false,"小猫暂时未能启动："+ex.Message);
                    }
                }));
            });
        }
        // 结束常驻街景底座（退出登录时）。
        void CloseStage()
        {
            ClientLoginWindow stage=StreetStage.Window;
            StreetStage.Window=null;
            StreetStage.Pet=null;
            if(stage==null)return;
            try{stage.CloseStage();}catch{}
        }
        public void Activate()
        {
            if(StreetStage.Window!=null)StreetStage.Window.ShowStage();
            if(controller!=null){controller.ShowFromSecondLaunch();return;}
            if(login!=null){login.WindowState=WindowState.Normal;login.Show();login.Activate();}
        }
    }

    // 常驻街景底座的全局入口（小猫右键菜单 / 托盘 / 退出流程共用）。
    public static class StreetStage
    {
        public static ClientLoginWindow Window;
        public static PetController Pet;
    }

    // 常驻底座的诊断日志：%LOCALAPPDATA%\MomoPet\stage.log
    public static class StageLog
    {
        static readonly object gate=new object();
        public static void Write(string message)
        {
            try
            {
                string dir=MomoPaths.DataDir();
                Directory.CreateDirectory(dir);
                lock(gate)
                {
                    for(int attempt=0;attempt<3;attempt++)
                    {
                        try
                        {
                            File.AppendAllText(Path.Combine(dir,"stage.log"),DateTime.Now.ToString("HH:mm:ss.fff")+"  "+message+"\r\n");
                            return;
                        }
                        catch(IOException) { System.Threading.Thread.Sleep(12); }
                    }
                }
            }
            catch { }
        }
    }

    // “收起 / 自动缩小”状态的持久化。
    public static class StreetStageConfig
    {
        static string FilePath
        {
            get { return Path.Combine(MomoPaths.DataDir(),"street-stage.txt"); }
        }
        public static bool AutoCompact { get; private set; }
        public static bool Collapsed { get; private set; }
        public static void Load()
        {
            AutoCompact=false;Collapsed=false;
            try
            {
                if(!File.Exists(FilePath))return;
                string[] lines=File.ReadAllLines(FilePath);
                for(int i=0;i<lines.Length;i++)
                {
                    string line=(lines[i]??"").Trim();
                    if(line.StartsWith("auto_compact="))AutoCompact=line.Substring(13).Trim()=="1";
                    else if(line.StartsWith("collapsed="))Collapsed=line.Substring(10).Trim()=="1";
                }
            }
            catch { }
        }
        public static void Save(bool autoCompact,bool collapsed)
        {
            AutoCompact=autoCompact;Collapsed=collapsed;
            try
            {
                Directory.CreateDirectory(MomoPaths.DataDir());
                File.WriteAllText(FilePath,"auto_compact="+(autoCompact?"1":"0")+"\r\ncollapsed="+(collapsed?"1":"0"));
            }
            catch { }
        }
    }
}
