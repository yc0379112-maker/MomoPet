using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace MomoPetApp
{
    // 登录页“街景皮肤”的输入数据。
    public sealed class StreetLoginInput
    {
        public string User;
        public string Pass;
        public string Nick;
        public bool Remember;
        public bool Registration;
    }

    // 负责把随包携带的 WebView2 组件和街景 HTML 释放到本机，并让编译器无感加载。
    public static class StreetLoginRuntime
    {
        static readonly object gate=new object();
        static Task<CoreWebView2Environment> environment;
        public static bool Available { get; private set; }

        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern IntPtr LoadLibrary(string path);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern bool SetDllDirectory(string path);

        static string BaseDir { get { return Path.Combine(MomoPaths.DataDir(),"webview2"); } }
        static string BinDir { get { return Path.Combine(BaseDir,"bin"); } }

        // 只能在登录窗口类型初始化时调用一次，确保后面用到 WebView2 程序集时已经能解析。
        public static void Ensure()
        {
            if(Available)return;
            lock(gate)
            {
                if(Available)return;
                Directory.CreateDirectory(BinDir);
                string core=Path.Combine(BinDir,"Microsoft.Web.WebView2.Core.dll");
                string wpf=Path.Combine(BinDir,"Microsoft.Web.WebView2.Wpf.dll");
                string loader=Path.Combine(BinDir,"WebView2Loader.dll");
                Extract("Microsoft.Web.WebView2.Core.dll",core);
                Extract("Microsoft.Web.WebView2.Wpf.dll",wpf);
                Extract("WebView2Loader.dll",loader);
                AppDomain.CurrentDomain.AssemblyResolve+=ResolveAssembly;
                SetDllDirectory(BinDir);
                if(LoadLibrary(loader)==IntPtr.Zero)throw new InvalidOperationException("WebView2 加载器初始化失败。");
                Available=true;
            }
        }

        static Assembly ResolveAssembly(object sender,ResolveEventArgs args)
        {
            try
            {
                string name=new AssemblyName(args.Name).Name;
                if(name=="Microsoft.Web.WebView2.Core"||name=="Microsoft.Web.WebView2.Wpf")
                {
                    string path=Path.Combine(BinDir,name+".dll");
                    if(File.Exists(path))return Assembly.LoadFrom(path);
                }
            }
            catch { }
            return null;
        }

        static void Extract(string resourceName,string target)
        {
            using(Stream source=typeof(StreetLoginRuntime).Assembly.GetManifestResourceStream(resourceName))
            {
                if(source==null)throw new InvalidOperationException("缺少内置组件："+resourceName);
                if(File.Exists(target)&&new FileInfo(target).Length==source.Length)return;
                string temp=target+".tmp";
                using(FileStream output=new FileStream(temp,FileMode.Create,FileAccess.Write,FileShare.None))
                    source.CopyTo(output);
                if(File.Exists(target))File.Delete(target);
                File.Move(temp,target);
            }
        }

        public static Task<CoreWebView2Environment> GetEnvironmentAsync()
        {
            if(environment==null)
            {
                string userData=Path.Combine(BaseDir,"user-data");
                Directory.CreateDirectory(userData);
                environment=CoreWebView2Environment.CreateAsync(null,userData,null);
            }
            return environment;
        }

        // 把街景 HTML 释放为本地文件，再通过虚拟域名加载，避免 file:// 的跨域限制。
        public static string EnsureHtml()
        {
            string dir=Path.Combine(BaseDir,"html");
            Directory.CreateDirectory(dir);
            Extract("street-login.html",Path.Combine(dir,"street.html"));
            return dir;
        }
    }

    // 承载街景登录页，并把它和真实登录逻辑、窗口按钮连接起来。
    public sealed class StreetLoginController : IDisposable
    {
        const string Host="momo.login";
        const string InjectedScript=@"
(function(){
  if(window.__momoBridge)return; window.__momoBridge=true;
  function $(id){return document.getElementById(id);}
  // C# -> 页面的第二条通道：走 WebMessage，不依赖 ExecuteScriptAsync。
  try{
    if(window.chrome&&chrome.webview)chrome.webview.addEventListener('message',function(e){
      var m=e&&e.data; if(!m||!m.__momo)return;
      try{
        if(m.__momo==='stage'&&window.momoHost)window.momoHost.enterStage({collapsed:!!m.collapsed,autoCompact:!!m.autoCompact});
        else if(m.__momo==='hub'&&window.momoHost)window.momoHost.setHub(m.data||{});
        else if(m.__momo==='state'&&window.momoHost)window.momoHost.setStageState(!!m.collapsed,!!m.autoCompact);
      }catch(err){}
    });
  }catch(e){}
  var dragging=false;
  function post(o){try{if(window.chrome&&chrome.webview)chrome.webview.postMessage(JSON.stringify(o));}catch(e){}}
  function setBusy(b){
    var btn=document.querySelector('#f .btn'); if(btn)btn.classList.toggle('busy',!!b);
    ['u','p','n','rem','eye'].forEach(function(id){var e=$(id);if(e)e.disabled=!!b;});
    var alt=$('mode'); if(alt)alt.disabled=!!b;
  }
  function setStatus(msg){
    var el=$('momoStatus'); if(!el)return;
    el.textContent=msg||'';
    el.style.opacity=msg?1:0;
  }
  function setResume(on,name){
    window.__momoResume=!!on; window.__momoResumeName=name||'';
    var hint=$('momoResumeHint'); if(!hint)return;
    var reg=$('fNick');
    if(on&&(reg&&!reg.hidden))on=false;
    hint.style.display=on?'block':'none';
    var b=hint.querySelector('b'); if(b)b.textContent=name||'';
  }
  function ensureUI(){
    var body=document.querySelector('.card .body'); var form=$('f');
    if(!body||!form)return;
    if(!$('momoStatus')){
      var st=document.createElement('div'); st.id='momoStatus';
      st.style.cssText='min-height:0;margin:9px 2px 0;font-size:12px;line-height:1.6;opacity:0;transition:opacity .2s;';
      form.parentNode.insertBefore(st,form.nextSibling);
    }
    if(!$('momoResumeHint')){
      var hint=document.createElement('div'); hint.id='momoResumeHint';
      hint.style.cssText='display:none;margin:0 0 14px;padding:10px 12px;border-radius:12px;font-size:12px;line-height:1.65;';
      form.parentNode.insertBefore(hint,form);
      var text=document.createElement('span');
      text.appendChild(document.createTextNode('已记住 '));
      var b=document.createElement('b'); text.appendChild(b);
      text.appendChild(document.createTextNode(' 的登录状态，可直接点击下方按钮进入；也可以输入密码切换账号。'));
      hint.appendChild(text);
    }
    if(!document.getElementById('momoStyle')){
      var style=document.createElement('style'); style.id='momoStyle';
      style.textContent='#momoStatus{color:#ffb3a3}body.day #momoStatus{color:#a24732}#momoResumeHint{background:rgba(255,255,255,.08);border:1px solid rgba(255,255,255,.16);color:inherit}body.day #momoResumeHint{background:rgba(90,60,30,.06);border:1px solid rgba(90,60,30,.14)}';
      (document.head||document.documentElement).appendChild(style);
    }
    // 网页原本是居中卡片（93vw×88vh），窗口里四周会露出深色页面背景，看起来像黑框；
    // 作为桌面窗口时让场景铺满整个窗口。
    if(!document.getElementById('momoFill')){
      var fill=document.createElement('style'); fill.id='momoFill';
      fill.textContent='html,body{width:100%!important;height:100%!important;margin:0!important;overflow:hidden!important;background:#0b0e13!important}.app{position:fixed!important;left:0!important;top:0!important;transform:none!important;width:100vw!important;height:100vh!important;max-width:none!important;max-height:none!important;border-radius:0!important;border:0!important;box-shadow:none!important;animation:none!important}';
      (document.head||document.documentElement).appendChild(fill);
      setTimeout(function(){try{window.dispatchEvent(new Event('resize'));}catch(e){}},60);
    }
  }
  // 登录成功后进入常驻底座：淡出登录卡片，在标题栏右侧放出“收起/自动缩小”。
  function ensureStageChrome(){
    if(!document.getElementById('momoStageStyle')){
      var style=document.createElement('style'); style.id='momoStageStyle';
      style.textContent=
        'body.momo-stage .wrap{opacity:0!important;pointer-events:none!important;transition:opacity .45s ease}'+
        '.win-bar{flex-wrap:nowrap!important}'+
        '.win-ic,.win-title,.win-sub,.win-btns{flex:0 0 auto!important;white-space:nowrap!important}'+
        '.win-title,.win-sub{min-width:0!important;width:auto!important;overflow:visible!important;text-overflow:clip!important}'+
        '.momo-stage-acts{display:none;align-items:center;flex:0 0 auto;flex-wrap:nowrap;gap:6px;margin-left:auto;margin-right:8px;pointer-events:auto;white-space:nowrap}'+
        'body.momo-stage .momo-stage-acts{display:flex}'+
        '.momo-pill{flex:0 0 auto;height:24px;padding:0 11px;border-radius:12px;border:1px solid rgba(255,255,255,.20);'+
        'background:rgba(18,15,14,.58);color:#f6eee4;font-size:11.5px;line-height:22px;cursor:pointer;white-space:nowrap;'+
        'backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);font-family:inherit}'+
        '.momo-pill:hover{border-color:rgba(255,196,140,.65)}'+
        '.momo-pill.on{background:rgba(224,157,95,.92);color:#1d120b;border-color:transparent;font-weight:600}'+
        'body.day .momo-pill{background:rgba(255,250,244,.78);color:#3a281c;border-color:rgba(90,60,30,.20)}'+
        'body.day .momo-pill.on{background:#c97b3c;color:#fff;border-color:transparent}';
      (document.head||document.documentElement).appendChild(style);
    }
    var bar=document.querySelector('.win-bar');
    if(bar&&!document.getElementById('momoStageActs')){
      var box=document.createElement('div'); box.id='momoStageActs'; box.className='momo-stage-acts';
      var auto=document.createElement('button'); auto.type='button'; auto.id='momoBtnAuto'; auto.className='momo-pill';
      auto.textContent='自动缩小:关';
      var collapse=document.createElement('button'); collapse.type='button'; collapse.id='momoBtnCollapse'; collapse.className='momo-pill';
      collapse.textContent='收起';
      box.appendChild(auto); box.appendChild(collapse);
      // .wb 可能嵌在 .win-btns 里，必须插到它真正的父节点，否则 insertBefore 会抛错。
      var firstWb=bar.querySelector('.wb');
      var holder=(firstWb&&firstWb.parentNode)?firstWb.parentNode:bar;
      if(firstWb)holder.insertBefore(box,firstWb); else holder.appendChild(box);
    }
  }
  var stageCollapsed=false;
  function applyStageChrome(){
    if(document.body&&document.body.classList)document.body.classList.toggle('momo-compact',!!stageCollapsed);
    var c=$('momoBtnCollapse'), a=$('momoBtnAuto');
    if(c)c.textContent=stageCollapsed?'展开':'收起';
    if(a){
      a.textContent=window.__momoAutoCompact?'自动缩小:开':'自动缩小:关';
      if(window.__momoAutoCompact)a.classList.add('on');else a.classList.remove('on');
    }
  }
  function esc(s){return String(s==null?'':s).replace(/[&<>]/g,function(c){return c=='&'?'&amp;':(c=='<'?'&lt;':'&gt;');});}
  function ensureHubStyle(){
    if(document.getElementById('momoHubStyle'))return;
    var st=document.createElement('style'); st.id='momoHubStyle';
    st.textContent=
      '#momoHub{position:fixed;left:clamp(26px,4.4vw,72px);top:66px;bottom:24px;width:clamp(336px,25.5vw,372px);'+
      'z-index:6;display:none;flex-direction:column;gap:14px;padding:18px 18px 16px;border-radius:16px;overflow:hidden auto;'+
      'background:linear-gradient(155deg,rgba(255,255,255,.16),rgba(255,255,255,.03) 45%,rgba(255,255,255,0) 70%),rgba(22,19,17,.68);'+
      'border:1px solid rgba(255,246,236,.16);backdrop-filter:blur(26px) saturate(1.4);-webkit-backdrop-filter:blur(26px) saturate(1.4);'+
      'color:#f6eee4;font-family:inherit;box-shadow:0 24px 60px -30px rgba(0,0,0,.75)}'+
      'body.momo-stage #momoHub{display:flex}'+
      'body.momo-stage.momo-compact #momoHub{display:none!important}'+
      'body.day #momoHub{background:linear-gradient(155deg,rgba(255,255,255,.72),rgba(255,255,255,.46)),rgba(252,247,240,.80);color:#33241a;border-color:rgba(90,60,30,.16)}'+
      '.hub-title{font-size:19px;font-weight:700;letter-spacing:.02em}'+
      '.hub-sub{margin-top:4px;font-size:12px;opacity:.72}'+
      '.hub-sec-h{display:flex;align-items:center;justify-content:space-between;margin:2px 0 8px;font-size:12px;font-weight:600;opacity:.8}'+
      '.hub-link{height:22px;padding:0 9px;border-radius:11px;border:1px solid rgba(255,255,255,.2);background:transparent;color:inherit;font-size:11px;cursor:pointer;font-family:inherit}'+
      'body.day .hub-link{border-color:rgba(90,60,30,.22)}'+
      '.hub-task{display:flex;align-items:center;gap:8px;padding:9px 10px;margin-bottom:6px;border-radius:10px;cursor:pointer;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.10)}'+
      'body.day .hub-task{background:rgba(90,60,30,.06);border-color:rgba(90,60,30,.12)}'+
      '.hub-task:hover,.hub-entry:hover{border-color:rgba(255,196,140,.6)}'+
      '.hub-task .t{flex:0 0 44px;font-size:12px;font-weight:600;opacity:.88}'+
      '.hub-task .n{flex:1;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'+
      '.hub-task .c{flex:0 0 auto;font-size:10.5px;padding:1px 7px;border-radius:9px;background:rgba(255,255,255,.12)}'+
      'body.day .hub-task .c{background:rgba(90,60,30,.10)}'+
      '.hub-task.late .t{color:#ff9d8a}'+
      'body.day .hub-task.late .t{color:#c2452d}'+
      '.hub-empty{padding:14px 10px;border-radius:10px;font-size:12.5px;line-height:1.6;opacity:.78;background:rgba(255,255,255,.05);border:1px dashed rgba(255,255,255,.16)}'+
      'body.day .hub-empty{background:rgba(90,60,30,.04);border-color:rgba(90,60,30,.18)}'+
      '.hub-grid{display:grid;grid-template-columns:1fr 1fr;gap:7px}'+
      '.hub-entry{position:relative;display:flex;align-items:center;gap:8px;height:38px;padding:0 10px;border-radius:10px;cursor:pointer;background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.10);font-size:12.5px}'+
      'body.day .hub-entry{background:rgba(90,60,30,.06);border-color:rgba(90,60,30,.12)}'+
      '.hub-entry .i{font-size:14px}'+
      '.hub-badge{position:absolute;right:8px;top:6px;min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:#d9663f;color:#fff;font-size:10px;line-height:16px;text-align:center}';
    (document.head||document.documentElement).appendChild(st);
  }
  function renderHub(d){
    d=d||{};
    // 常驻底座状态随“今日面板”一起下发：只要面板数据能送到，界面就一定切到陪伴模式。
    if(d.stage){
      stageCollapsed=!!d.stage.collapsed;
      window.__momoAutoCompact=!!d.stage.autoCompact;
      document.body.classList.add('momo-stage');
      try{ensureStageChrome();}catch(e){}
      applyStageChrome();
    }
    ensureHubStyle();
    var host=$('momoHub');
    if(!host){host=document.createElement('div');host.id='momoHub';document.body.appendChild(host);}
    var tasks=d.tasks||[],entries=d.entries||[];
    var h='<div><div class=hub-title>'+esc(d.greet||'你好')+(d.nick?('，'+esc(d.nick)):'')+'</div>'+
          '<div class=hub-sub>'+esc(d.date||'')+' · 今日 '+tasks.length+' 项提醒</div></div>';
    h+='<div><div class=hub-sec-h><span>今日提醒</span><button type=button class=hub-link id=hubRefresh>刷新</button></div><div id=hubTasks>';
    if(!tasks.length){
      h+='<div class=hub-empty>今天还没有待办提醒。<br>打开「工作记录」可以随时记一条。</div>';
    }else{
      for(var i=0;i<tasks.length;i++){
        var t=tasks[i];
        h+='<div class=hub-task'+(t.overdue?' late':'')+' data-key=worklog><span class=t>'+esc(t.time)+'</span><span class=n>'+esc(t.title)+'</span><span class=c>'+esc(t.cat)+'</span></div>';
      }
    }
    h+='</div></div>';
    h+='<div><div class=hub-sec-h><span>快捷入口</span></div><div class=hub-grid>';
    for(var j=0;j<entries.length;j++){
      var e=entries[j];
      h+='<div class=hub-entry data-key='+esc(e.key)+'><span class=i>'+esc(e.icon)+'</span><span>'+esc(e.label)+'</span>'+(e.badge?('<span class=hub-badge>'+esc(e.badge)+'</span>'):'')+'</div>';
    }
    h+='</div></div>';
    host.innerHTML=h;
  }
  window.momoHost={
    setBusy:setBusy,
    setStatus:setStatus,
    setResume:setResume,
    clearPassword:function(){var p=$('p');if(p)p.value='';},
    focus:function(){var u=$('u');if(u)u.focus();},
    enterStage:function(o){
      o=o||{};
      stageCollapsed=!!o.collapsed; window.__momoAutoCompact=!!o.autoCompact;
      document.body.classList.add('momo-stage');
      try{ensureStageChrome();}catch(e){}
      applyStageChrome();
    },
    setStageState:function(collapsed,autoCompact){
      stageCollapsed=!!collapsed; window.__momoAutoCompact=!!autoCompact;
      applyStageChrome();
    },
    setHub:function(d){renderHub(d);},
    init:function(o){
      o=o||{}; ensureUI();
      if(o.stage){
        stageCollapsed=!!o.stage.collapsed; window.__momoAutoCompact=!!o.stage.autoCompact;
        document.body.classList.add('momo-stage');
        try{ensureStageChrome();}catch(e){}
        applyStageChrome();
      }
      var u=$('u'),p=$('p'),n=$('n'),rem=$('rem');
      if(u)u.value=o.user||'';
      if(n)n.value=o.nick||'';
      if(p)p.value=o.pass||'';
      if(rem&&typeof o.remember==='boolean')rem.checked=o.remember;
      var fn=$('fNick'),mode=$('mode');
      if(o.registration&&fn&&fn.hidden&&mode)mode.click();
      else if(!o.registration&&fn&&!fn.hidden&&mode)mode.click();
      setResume(!!o.resume,o.name||o.user||'');
      if(o.busy)setBusy(true);
      setStatus(o.status||'');
    }
  };
  document.addEventListener('submit',function(e){
    var f=e.target;
    if(!f||f.id!=='f')return;
    e.preventDefault(); e.stopImmediatePropagation();
    var u=$('u'),p=$('p'),n=$('n'),rem=$('rem'),fn=$('fNick');
    post({type:'submit',user:u?u.value:'',pass:p?p.value:'',nick:n?n.value:'',remember:rem?!!rem.checked:true,registration:fn?!fn.hidden:false});
  },true);
  document.addEventListener('click',function(e){
    var t=e.target;
    if(!t||!t.closest)return;
    var wb=t.closest('.wb');
    if(wb){
      e.preventDefault(); e.stopImmediatePropagation();
      post({type:'win',action:wb.getAttribute('data-win')||''});
      return;
    }
    var hubItem=t.closest('.hub-entry,.hub-task');
    if(hubItem){
      e.preventDefault(); e.stopImmediatePropagation();
      post({type:'open',key:hubItem.getAttribute('data-key')||''});
      return;
    }
    if(t.id==='hubRefresh'){
      e.preventDefault(); e.stopImmediatePropagation();
      post({type:'refresh'});
      return;
    }
    var pill=t.closest('#momoBtnCollapse,#momoBtnAuto');
    if(pill){
      e.preventDefault(); e.stopImmediatePropagation();
      post({type:pill.id==='momoBtnCollapse'?'stage_collapse':'stage_auto'});
      return;
    }
    if(t.id==='mode'){
      setTimeout(function(){
        var fn=$('fNick'),hint=$('momoResumeHint');
        if(hint)hint.style.display=(fn&&!fn.hidden)?'none':(window.__momoResume?'block':'none');
      },0);
    }
  },true);
  document.addEventListener('mousedown',function(e){
    var t=e.target;
    if(!t||!t.closest)return;
    if(t.closest('.wb')||t.closest('.momo-stage-acts'))return;
    var bar=document.querySelector('.win-bar');
    if(!bar)return;
    var r=bar.getBoundingClientRect();
    if(e.clientY>=r.top&&e.clientY<=r.bottom){
      e.preventDefault();e.stopPropagation();
      dragging=true;post({type:'dragstart'});
    }
  },true);
  document.addEventListener('mousemove',function(e){
    if(dragging)post({type:'dragmove'});
  },true);
  document.addEventListener('mouseup',function(e){
    if(dragging){dragging=false;post({type:'dragend'});}
  },true);
  document.addEventListener('pointerdown',function(e){
    var t=e.target;
    if(!t||!t.closest)return;
    if(t.closest('.wb')||t.closest('.momo-stage-acts'))return;
    var bar=document.querySelector('.win-bar');
    if(!bar)return;
    var r=bar.getBoundingClientRect();
    if(e.clientY>=r.top&&e.clientY<=r.bottom)e.stopPropagation();
  },true);
  document.addEventListener('contextmenu',function(e){
    var t=e.target;
    if(t&&t.closest&&t.closest('input,textarea'))return;
    e.preventDefault(); post({type:'menu'});
  },true);
  document.addEventListener('DOMContentLoaded',function(){ensureUI();});
})();";

        readonly Window owner;
        readonly WebView2 view;
        bool ready,disposed,begun;
        bool pendingStage,pendingCollapsed,pendingAuto;
        bool stageRequested,stageCollapsed,stageAuto;
        bool dragging;
        int dragCursorX,dragCursorY;
        bool pendingBusy;
        string pendingStatus="";
        string initUser="",initNick="",initPass="",initResumeName="";
        bool initRemember=true,initResume,initRegistration;

        public FrameworkElement View { get { return view; } }
        public event Action<StreetLoginInput> Submitted;
        public event Action MinimizeRequested;
        public event Action MaximizeRequested;
        public event Action CloseRequested;
        public event Action MenuRequested;
        public event Action StageCollapseRequested;
        public event Action StageAutoCompactRequested;
        public event Action<string> StageOpenRequested;
        public event Action StageRefreshRequested;
        public event Action<string> Failed;

        public StreetLoginController(Window owner)
        {
            this.owner=owner;
            StreetLoginRuntime.Ensure();
            view=new WebView2();
            view.DefaultBackgroundColor=System.Drawing.Color.FromArgb(255,17,14,12);
            view.NavigationCompleted+=OnNavigationCompleted;
            view.WebMessageReceived+=OnMessage;
        }

        public void Initialize(string user,string nick,string pass,bool remember,bool resume,bool registration,string resumeName,bool busy,string status)
        {
            Prepare(user,nick,pass,remember,resume,registration,resumeName,busy,status);
            Begin();
        }

        // WPF 的事件循环还没跑起来时（登录窗口在 app.Run 之前创建），
        // EnsureCoreWebView2Async 会报错；先记下初始状态，等窗口 Loaded 后再启动。
        public void Prepare(string user,string nick,string pass,bool remember,bool resume,bool registration,string resumeName,bool busy,string status)
        {
            initUser=user??"";initNick=nick??"";initPass=pass??"";initRemember=remember;
            initResume=resume;initRegistration=registration;initResumeName=resumeName??"";
            pendingBusy=busy;pendingStatus=status??"";
        }

        public void Begin()
        {
            if(begun||disposed)return;
            begun=true;
            BeginCore();
        }

        async void BeginCore()
        {
            try
            {
                CoreWebView2Environment environment=await StreetLoginRuntime.GetEnvironmentAsync();
                if(disposed)return;
                await view.EnsureCoreWebView2Async(environment);
                if(disposed)return;
                CoreWebView2 core=view.CoreWebView2;
                core.Settings.AreDevToolsEnabled=false;
                core.Settings.IsStatusBarEnabled=false;
                core.Settings.AreDefaultContextMenusEnabled=true;
                // 本地登录页不需要任何系统权限（例如定位），直接拒绝，避免弹窗打断输入。
                core.PermissionRequested+=OnPermissionRequested;
                core.SetVirtualHostNameToFolderMapping(Host,StreetLoginRuntime.EnsureHtml(),CoreWebView2HostResourceAccessKind.Allow);
                await core.AddScriptToExecuteOnDocumentCreatedAsync(InjectedScript);
                if(disposed)return;
                core.Navigate("https://"+Host+"/street.html");
            }
            catch(Exception error)
            {
                if(!disposed&&Failed!=null)Failed(error.Message);
            }
        }

        void OnPermissionRequested(object sender,CoreWebView2PermissionRequestedEventArgs e)
        {
            e.State=CoreWebView2PermissionState.Deny;
        }

        void OnNavigationCompleted(object sender,CoreWebView2NavigationCompletedEventArgs e)
        {
            if(disposed||!e.IsSuccess)return;
            ready=true;
            StageLog.Write("navigation completed, page ready");
            ApplyState();
            if(pendingStage)
            {
                pendingStage=false;
                EnterStageMode(pendingCollapsed,pendingAuto);
            }
        }

        void ApplyState()
        {
            if(disposed||!ready||view.CoreWebView2==null)return;
            var payload=new Dictionary<string,object>();
            payload["user"]=initUser;payload["nick"]=initNick;payload["pass"]=initPass;
            payload["remember"]=initRemember;payload["resume"]=initResume;payload["registration"]=initRegistration;payload["name"]=initResumeName;
            payload["busy"]=pendingBusy;payload["status"]=pendingStatus;
            if(stageRequested)
            {
                var stage=new Dictionary<string,object>();
                stage["collapsed"]=stageCollapsed;stage["autoCompact"]=stageAuto;
                payload["stage"]=stage;
            }
            string json=new JavaScriptSerializer().Serialize(payload);
            Execute("window.momoHost&&window.momoHost.init("+json+")");
        }

        void OnMessage(object sender,CoreWebView2WebMessageReceivedEventArgs e)
        {
            if(disposed)return;
            string json;
            try { json=e.TryGetWebMessageAsString(); }
            catch { return; }
            Dictionary<string,object> data;
            try { data=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(json); }
            catch { return; }
            if(data==null)return;
            string type=Convert.ToString(data.ContainsKey("type")?data["type"]:"");
            if(type=="submit")
            {
                var input=new StreetLoginInput
                {
                    User=Convert.ToString(data.ContainsKey("user")?data["user"]:""),
                    Pass=Convert.ToString(data.ContainsKey("pass")?data["pass"]:""),
                    Nick=Convert.ToString(data.ContainsKey("nick")?data["nick"]:""),
                    Remember=!data.ContainsKey("remember")||Convert.ToBoolean(data["remember"]),
                    Registration=data.ContainsKey("registration")&&Convert.ToBoolean(data["registration"])
                };
                if(Submitted!=null)Submitted(input);
            }
            else if(type=="win")
            {
                string action=Convert.ToString(data.ContainsKey("action")?data["action"]:"");
                if(action=="min"&&MinimizeRequested!=null)MinimizeRequested();
                else if(action=="max"&&MaximizeRequested!=null)MaximizeRequested();
                else if(action=="close"&&CloseRequested!=null)CloseRequested();
            }
            else if(type=="dragstart")StartDrag();
            else if(type=="dragmove")UpdateDrag();
            else if(type=="dragend")EndDrag();
            else if(type=="menu"&&MenuRequested!=null)MenuRequested();
            else if(type=="stage_collapse"&&StageCollapseRequested!=null)StageCollapseRequested();
            else if(type=="stage_auto"&&StageAutoCompactRequested!=null)StageAutoCompactRequested();
            else if(type=="open"&&StageOpenRequested!=null)StageOpenRequested(Convert.ToString(data.ContainsKey("key")?data["key"]:""));
            else if(type=="refresh"&&StageRefreshRequested!=null)StageRefreshRequested();
        }

        public bool Ready { get { return ready&&!disposed; } }

        // 登录成功后页面上常驻桌面的两个开关。
        public void EnterStageMode(bool collapsed,bool autoCompact)
        {
            if(disposed)return;
            stageRequested=true;stageCollapsed=collapsed;stageAuto=autoCompact;
            StageLog.Write("EnterStageMode ready="+ready+" collapsed="+collapsed+" auto="+autoCompact);
            if(!ready){pendingStage=true;pendingCollapsed=collapsed;pendingAuto=autoCompact;StageLog.Write("enterStage deferred (page not ready)");return;}
            string js="window.momoHost&&window.momoHost.enterStage({collapsed:"+(collapsed?"true":"false")+",autoCompact:"+(autoCompact?"true":"false")+"})";
            RunStageScript(js,"enterStage");
            PostStageMessage("{\"__momo\":\"stage\",\"collapsed\":"+(collapsed?"true":"false")+",\"autoCompact\":"+(autoCompact?"true":"false")+"}");
        }

        // 把“今日面板”的数据推给页面。
        public void SetHub(string json)
        {
            if(disposed||!ready||string.IsNullOrEmpty(json))return;
            RunStageScript("window.momoHost&&window.momoHost.setHub("+json+")","setHub");
            PostStageMessage("{\"__momo\":\"hub\",\"data\":"+json+"}");
        }

        // 回读页面状态，确认陪伴形态真的生效（body 的 class、面板节点、所在文档）。
        public void LogStageDebug()
        {
            if(disposed||view==null||view.CoreWebView2==null){StageLog.Write("debug skipped");return;}
            string js="(function(){var r={url:location.href,frames:window.frames.length,ifr:document.querySelectorAll('iframe').length,body:!!document.body,cls:(document.body?document.body.className:'(none)'),bridge:!!window.__momoBridge,host:typeof window.momoHost};"+
                "try{var H=window.momoHost;if(H&&H.setHub){H.setHub({stage:{collapsed:false,autoCompact:false},tasks:[],entries:[]});r.hubAfter=(document.getElementById('momoHub')?'yes':'no');r.clsAfter=(document.body?document.body.className:'');}else r.noSetHub=1;}catch(e){r.err=String((e&&e.message)||e);}"+
                "return JSON.stringify(r);})()";
            RunStageScript(js,"debug");
        }

        // 第二条下发通道：WebMessage（页面侧已监听 __momo 消息）。
        void PostStageMessage(string json)
        {
            if(disposed||view==null||view.CoreWebView2==null){StageLog.Write("post skipped (no CoreWebView2)");return;}
            try { view.CoreWebView2.PostWebMessageAsJson(json); StageLog.Write("post ok "+json.Substring(0,Math.Min(48,json.Length))); }
            catch(Exception error) { StageLog.Write("post threw "+error.Message); }
        }

        void RunStageScript(string js,string tag)
        {
            if(view==null||view.CoreWebView2==null){StageLog.Write(tag+" skipped (no CoreWebView2)");return;}
            try
            {
                view.CoreWebView2.ExecuteScriptAsync(js).ContinueWith(delegate(Task<string> task)
                {
                    string result=task.IsFaulted?("ERR "+(task.Exception==null?"":task.Exception.InnerException.Message)):task.Result;
                    StageLog.Write(tag+" -> "+(result??"null"));
                });
            }
            catch(Exception error) { StageLog.Write(tag+" threw "+error.Message); }
        }

        public void UpdateStageButtons(bool collapsed,bool autoCompact)
        {
            if(disposed||!ready)return;
            Execute("window.momoHost&&window.momoHost.setStageState("+(collapsed?"true":"false")+","+(autoCompact?"true":"false")+")");
        }

        void StartDrag()
        {
            if(owner.WindowState!=WindowState.Normal)return;
            POINT point;
            if(!GetCursorPos(out point))return;
            dragCursorX=point.X;
            dragCursorY=point.Y;
            dragging=true;
        }

        void UpdateDrag()
        {
            if(!dragging||disposed)return;
            if(owner.WindowState!=WindowState.Normal){dragging=false;return;}
            POINT point;
            if(!GetCursorPos(out point))return;
            DpiScale dpi=VisualTreeHelper.GetDpi(owner);
            owner.Left+=(point.X-dragCursorX)/dpi.DpiScaleX;
            owner.Top+=(point.Y-dragCursorY)/dpi.DpiScaleY;
            dragCursorX=point.X;
            dragCursorY=point.Y;
        }

        void EndDrag()
        {
            dragging=false;
        }

        public void SetBusy(bool value)
        {
            pendingBusy=value;
            if(ready)Execute("window.momoHost&&window.momoHost.setBusy("+(value?"true":"false")+")");
        }

        public void SetStatus(string message)
        {
            pendingStatus=message??"";
            if(ready)Execute("window.momoHost&&window.momoHost.setStatus("+JsonString(pendingStatus)+")");
        }

        public void SetResume(bool value,string name)
        {
            initResume=value;initResumeName=name??"";
            if(ready)Execute("window.momoHost&&window.momoHost.setResume("+(value?"true":"false")+","+JsonString(initResumeName)+")");
        }

        public void ClearPassword()
        {
            initPass="";
            if(ready)Execute("window.momoHost&&window.momoHost.clearPassword()");
        }

        public void Focus()
        {
            if(ready)Execute("window.momoHost&&window.momoHost.focus()");
            else view.Focus();
        }

        // 换肤时把网页里已经输入的内容带回 WPF 登录页。
        public void ReadValues(Action<StreetLoginInput> done)
        {
            if(disposed||!ready||view.CoreWebView2==null)
            {
                if(done!=null)done(null);
                return;
            }
            const string script="(function(){var u=document.getElementById('u'),p=document.getElementById('p'),n=document.getElementById('n'),r=document.getElementById('rem'),fn=document.getElementById('fNick');return {user:u?u.value:'',pass:p?p.value:'',nick:n?n.value:'',remember:r?!!r.checked:true,registration:fn?!fn.hidden:false};})()";
            view.CoreWebView2.ExecuteScriptAsync(script).ContinueWith(delegate(Task<string> task)
            {
                StreetLoginInput input=null;
                try
                {
                    if(task.Status==TaskStatus.RanToCompletion&&!String.IsNullOrWhiteSpace(task.Result))
                    {
                        Dictionary<string,object> data=new JavaScriptSerializer().Deserialize<Dictionary<string,object>>(task.Result);
                        if(data!=null)
                        {
                            input=new StreetLoginInput
                            {
                                User=Convert.ToString(data.ContainsKey("user")?data["user"]:""),
                                Pass=Convert.ToString(data.ContainsKey("pass")?data["pass"]:""),
                                Nick=Convert.ToString(data.ContainsKey("nick")?data["nick"]:""),
                                Remember=!data.ContainsKey("remember")||Convert.ToBoolean(data["remember"]),
                                Registration=data.ContainsKey("registration")&&Convert.ToBoolean(data["registration"])
                            };
                        }
                    }
                }
                catch { }
                if(done!=null)done(input);
            });
        }

        void Execute(string script)
        {
            if(disposed||view.CoreWebView2==null)return;
            try { view.CoreWebView2.ExecuteScriptAsync(script); }
            catch { }
        }

        static string JsonString(string value)
        {
            return new JavaScriptSerializer().Serialize(value??"");
        }

        public void Dispose()
        {
            if(disposed)return;
            disposed=true;ready=false;
            try { view.Dispose(); }
            catch { }
        }

        [StructLayout(LayoutKind.Sequential)]
        struct POINT
        {
            public int X;
            public int Y;
        }

        [DllImport("user32.dll")]
        static extern bool GetCursorPos(out POINT point);
    }
}
