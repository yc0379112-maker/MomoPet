/* ---------- 云同步（阿里云 Tablestore + OSS）配置 ---------- */
(function () {
  'use strict';

  var modal = document.getElementById('modal-cloud-setup');
  if (!modal) return;

  function $(id) { return document.getElementById(id); }

  var btnOpen = $('btn-cloud-settings');
  var dot = $('cloud-set-dot');
  var pillState = $('cloud-pill-state');
  var pillStore = $('cloud-pill-store');
  var msgEl = $('cloud-msg');
  var btnSave = $('btn-cloud-save');
  var btnPull = $('btn-cloud-pull');

  var view = null;
  var busy = false;
  var saveLabel = '保存并连接';
  var lastStoreError = '';

  // 云同步没就绪时不再锁死工作台：只挂一条顶部提示 + 后台自动重连。
  // 使用者可以先用起来，连上后自动进入同步，不会再出现「卡在等账号进不去」。
  var bannerEl = null;
  var retryTimer = null;
  var retryDelay = 8000;
  var RETRY_MIN = 8000;
  var RETRY_MAX = 60000;
  var wasOffline = false;
  // 启动宽容期：刚打开 / 刚刷新时，账号服务和云端可能还在忙（比如正在做首轮全量同步），
  // 一次探测失败不代表真的断开，先静默重试几次，都失败才挂提示条。
  var startupGrace = false;
  var lastFailReason = '';
  // 本机单机模式：从没配过云端也没登录账号。这类用户不需要云同步提示条，
  // 一旦挂常驻横幅反而会挡住顶栏和标签页，所以静默跳过，只保留「云同步」按钮可主动配置。
  var localOnlyMode = false;

  function isLocalOnly(cfg) {
    return Boolean(cfg && !isAccount(cfg) && !cfg.accessKeyId && !cfg.hasSecret);
  }

  // 账号模式：身份由桌宠账号统一校验，本机既不保存也不填写 AccessKey
  function isAccount(v) {
    return Boolean(v && v.mode === 'account');
  }

  function fieldOf(el) {
    if (!el) return null;
    if (el.closest) return el.closest('.ai-field');
    var p = el.parentNode;
    while (p && p.nodeType === 1 && String(p.className || '').indexOf('ai-field') < 0) p = p.parentNode;
    return p && p.nodeType === 1 ? p : null;
  }

  function toast(msg, type) {
    if (typeof window.__toast === 'function') { window.__toast(msg, type || ''); return; }
    var box = $('ai-toast-box');
    if (!box) { box = document.createElement('div'); box.id = 'ai-toast-box'; box.className = 'ai-toast-box'; document.body.appendChild(box); }
    var el = document.createElement('div');
    el.className = 'ai-toast' + (type ? ' ' + type : '');
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(function () { el.remove(); }, 2800);
  }

  function setMsg(text, type) {
    if (!msgEl) return;
    msgEl.textContent = text || '';
    msgEl.className = 'cloud-msg' + (type ? ' ' + type : '');
  }

  function api(url, opts) {
    var cfg = opts || {};
    return fetch(url, {
      method: cfg.method || 'GET',
      headers: cfg.body ? { 'Content-Type': 'application/json' } : undefined,
      body: cfg.body ? JSON.stringify(cfg.body) : undefined,
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok) {
          var err = new Error(data.error || ('HTTP ' + res.status));
          err.data = data;
          throw err;
        }
        return data;
      });
    });
  }

  function applyView(v) {
    if (!v) return;
    view = v;
    var account = isAccount(v);

    var akId = $('cl-ak-id');
    if (akId) {
      akId.value = '';
      akId.placeholder = account
        ? '由博道咪账号统一登录 · 无需填写'
        : (v.accessKeyId ? ('已保存 ' + v.accessKeyId + ' · 留空则不修改') : 'LTAI...');
    }
    var akSecret = $('cl-ak-secret');
    if (akSecret) {
      akSecret.value = '';
      akSecret.placeholder = account
        ? '由博道咪账号统一登录 · 无需填写'
        : (v.hasSecret ? '已保存 · 留空则不修改' : '填写 AccessKey Secret');
    }
    // 账号模式把两项密钥输入整体收起，避免使用者以为是没配置
    [fieldOf(akId), fieldOf(akSecret)].forEach(function (box) {
      if (box) box.style.display = account ? 'none' : '';
    });
    if ($('cl-toggle-secret')) $('cl-toggle-secret').disabled = account;
    if ($('cloud-advanced')) $('cloud-advanced').style.display = account ? 'none' : '';
    if ($('cloud-tip')) {
      $('cloud-tip').textContent = account
        ? '已用博道咪账号连接共享平台：素材库、底稿、社区文章、组件素材库、模板库、推产品文档与图片都存在云端，团队所有人看到的是同一份数据，谁都可以修改，改完其他人几秒内自动同步。无需填写任何密钥。'
        : '只需填写 AccessKey 两项：素材库、底稿、社区文章、组件素材库、模板库、推产品文档与图片都会存到阿里云，团队所有人看到的是同一份数据，谁都可以修改，改完其他人几秒内自动同步。接入地址、实例名、Bucket、地域均已内置，无需填写。凭证只保存在本机，不会写进安装包。';
    }
    saveLabel = account ? '重新连接' : '保存并连接';
    if (btnSave && !busy) btnSave.textContent = saveLabel;

    if ($('cl-ts-endpoint')) $('cl-ts-endpoint').value = v.tsEndpoint || '';
    if ($('cl-ts-instance')) $('cl-ts-instance').value = v.tsInstance || '';
    if ($('cl-ts-prefix')) $('cl-ts-prefix').value = v.tablePrefix || '';
    if ($('cl-oss-region')) $('cl-oss-region').value = v.ossRegion || '';
    if ($('cl-oss-bucket')) $('cl-oss-bucket').value = v.ossBucket || '';
    if ($('cl-oss-base')) $('cl-oss-base').value = v.ossPublicBase || '';

    renderPills(v, null);
  }

  // 「连上了」和「同步成功」是两件事：配置就绪、能读到云端，不代表本机改动真的推上去了。
  // 有待传 / 推不上去 / 上次报错时，这里返回问题条数，顶部入口也跟着变黄，不再一律显示正常。
  // 拉取类错误是「粘滞」的：只要报过一次，后面即使拉取恢复正常，
  // 只要没满足清空条件，lastError 会一直挂在那里，界面就永远显示「同步异常」。
  // 这里按时间戳兜底：错误时间早于最近一次成功拉取，就视为已经过去的事，不再报错。
  function activeStoreError(store) {
    if (!store) return '';
    var err = String(store.lastError || '');
    if (!err) return '';
    var at = Number(store.lastErrorAt || 0) || 0;
    var pulled = Number(store.lastPullAt || 0) || 0;
    var isPull = store.lastErrorScope === 'pull' || err.indexOf('拉取失败') === 0;
    if (isPull && pulled > at) return '';
    return err;
  }

  function storeTrouble(store) {
    if (!store || !store.enabled) return 0;
    var b = store.lastBoot || {};
    var n = Number(store.stuckCount || 0) || 0;
    if (activeStoreError(store) || b.ok === false) n = Math.max(n, 1);
    return n;
  }

  function renderPills(v, store) {
    var cfg = v || view || {};
    var trouble = storeTrouble(store);
    if (pillState) {
      var ok = Boolean(cfg.ready);
      var label = ok
        ? (isAccount(cfg) ? '已连接共享平台' : '已连接云端')
        : (cfg.missing && cfg.missing.length ? ('还缺 ' + cfg.missing.length + ' 项配置') : '未配置');
      if (ok && trouble) label += ' · 有内容没同步';
      pillState.textContent = label;
      pillState.className = 'cloud-pill' + (ok ? (trouble ? ' warn' : ' ok') : ' bad');
    }
    if (pillStore && store) {
      var b = store.lastBoot || {};
      var txt = '云端 ' + (store.cloudDocs || 0) + ' · 本机 ' + (store.localDocs || store.docs || 0);
      if (store.pending) txt += ' · 待传 ' + store.pending;
      var bad = false;
      if (b.ok === false) { txt += ' · 上云失败'; bad = true; }
      else if (b.failed) { txt += ' · ' + b.failed + ' 份失败'; bad = true; }
      lastStoreError = activeStoreError(store);
      if (lastStoreError) {
        if (!bad) txt += ' · 同步异常';
        if (store.pending) txt += '（' + store.pending + ' 条待重试）';
        bad = true;
      }
      if (store.stuckCount) { txt += ' · ' + store.stuckCount + ' 条推不上去'; bad = true; }
      // 同步通道只做提示，不改变任何轮询频率与业务行为
      var syncNote = '';
      if (store.syncEffectiveMode === 'v2') syncNote = '同步通道：增量同步（只拉变化）';
      else if (store.syncConfiguredMode === 'shadow') syncNote = '同步通道：影子比对（仅验收用）';
      else if (store.v2LastFallbackReason) syncNote = '同步通道：已回退旧路径（' + store.v2LastFallbackReason + '）';
      pillStore.textContent = txt;
      pillStore.className = 'cloud-pill' + (store.enabled ? (bad ? ' bad' : ' ok') : '') + (lastStoreError ? ' clickable' : '');
      pillStore.title = lastStoreError ? ('同步异常：' + lastStoreError + '（点击查看）') : syncNote;
    }
    if (dot) {
      dot.classList.toggle('on', Boolean(cfg.ready) && !trouble);
      dot.classList.toggle('warn', Boolean(cfg.ready) && trouble > 0);
    }
    if (btnOpen) {
      if (cfg.ready && trouble) btnOpen.title = '云同步已连接，但有 ' + trouble + ' 处没同步成功 · 点开看原因';
      else btnOpen.title = cfg.ready ? '云同步已连接 · 多台电脑共用同一份数据' : '配置阿里云同步（多台电脑共用同一份数据）';
    }
  }

  // 首次上云的结果记在 store.lastBoot 里。云端一份都没有的时候，
  // 绝不能显示「与本机数据一致」，否则使用者会以为已经同步好了。
  function bootNote(store) {
    if (!store || !store.enabled) return null;
    var b = store.lastBoot;
    if (!b || !b.at) return null;
    if (b.ok === false) return { text: '首次上云失败：' + (b.error || '未知原因'), kind: 'bad' };
    if (b.failed) return { text: '首次上云有 ' + b.failed + ' 份文档没能推送：' + (b.error || ''), kind: 'bad' };
    if (!b.pushed && !(store.docs > 0)) return { text: '已连接云端，但云端目前还没有你的数据（首次上云 0 份）。', kind: 'bad' };
    return null;
  }

  function refreshStatus(silent) {
    return api('/api/cloud/status').then(function (data) {
      applyView(data.config);
      renderPills(data.config, data.store);
      if (!silent) {
        var note = bootNote(data.store);
        var storeErr = activeStoreError(data.store);
        if (note) setMsg(note.text, note.kind);
        else if (storeErr) setMsg('上次同步异常：' + storeErr, 'bad');
      }
      return data;
    }).catch(function (e) {
      if (!silent) setMsg('读取云同步状态失败：' + e.message, 'bad');
      return null;
    });
  }

  function buildPayload() {
    var p = {};
    var akId = $('cl-ak-id') ? $('cl-ak-id').value.trim() : '';
    var akSecret = $('cl-ak-secret') ? $('cl-ak-secret').value.trim() : '';
    if (akId) p.ALIYUN_ACCESS_KEY_ID = akId;
    if (akSecret) p.ALIYUN_ACCESS_KEY_SECRET = akSecret;
    p.ALIYUN_TS_ENDPOINT = $('cl-ts-endpoint') ? $('cl-ts-endpoint').value.trim() : '';
    p.ALIYUN_TS_INSTANCE = $('cl-ts-instance') ? $('cl-ts-instance').value.trim() : '';
    p.ALIYUN_TS_TABLE_PREFIX = $('cl-ts-prefix') ? $('cl-ts-prefix').value.trim() : '';
    p.ALIYUN_OSS_REGION = $('cl-oss-region') ? $('cl-oss-region').value.trim() : '';
    p.ALIYUN_OSS_BUCKET = $('cl-oss-bucket') ? $('cl-oss-bucket').value.trim() : '';
    p.ALIYUN_OSS_PUBLIC_BASE = $('cl-oss-base') ? $('cl-oss-base').value.trim() : '';
    return p;
  }

  function imgCount(imgs) {
    if (!imgs) return 0;
    var n = 0;
    ['assets', 'chiying', 'firstbuy', 'jielan'].forEach(function (k) {
      var it = imgs[k];
      if (it && typeof it.pulled === 'number') n += it.pulled;
    });
    return n;
  }

  function imgRemoved(imgs) {
    if (!imgs) return 0;
    var n = 0;
    ['assets', 'chiying', 'firstbuy', 'jielan'].forEach(function (k) {
      var it = imgs[k];
      if (it && typeof it.removed === 'number') n += it.removed;
    });
    return n;
  }

  function lock(on) {
    busy = on;
    if (btnSave) { btnSave.disabled = on; btnSave.textContent = on ? '连接中…' : saveLabel; }
    if (btnPull) btnPull.disabled = on;
  }

  /* ---------------- 发布新版本：只有发布者能用 ---------------- */

  var releaseState = null;
  var pickedFile = null;
  var uploading = false;
  var VER_RE = /^[A-Za-z0-9._-]{1,40}$/;

  function fmtSize(n) {
    if (!n && n !== 0) return '';
    if (n >= 1024 * 1024) return (n / 1024 / 1024).toFixed(1) + ' MB';
    return Math.max(1, Math.round(n / 1024)) + ' KB';
  }

  function setReleaseProgress(text, type) {
    var el = $('release-progress');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'cloud-msg' + (type ? ' ' + type : '');
  }

  function renderRelease(data) {
    releaseState = data || null;
    var box = $('cloud-release');
    if (!box) return;
    var can = Boolean(data && data.canPublish === true);
    box.hidden = !can;
    if (!can) return;

    var cur = $('release-current');
    var rel = data && data.release;
    if (cur) {
      if (rel && rel.version) {
        cur.textContent = '当前 ' + rel.version + ' · ' + fmtSize(rel.size);
        cur.className = 'cloud-pill ok';
      } else {
        cur.textContent = '尚无发布';
        cur.className = 'cloud-pill';
      }
    }

    var hist = $('release-history');
    if (hist) {
      var list = (rel && rel.version) ? [rel].concat(rel.history || []) : ((rel && rel.history) || []);
      if (!list.length) {
        hist.hidden = true;
        hist.innerHTML = '';
      } else {
        hist.hidden = false;
        hist.innerHTML = list.map(function (h) {
          var when = h.publishedAt ? String(h.publishedAt).slice(0, 10) : '';
          var by = h.publishedBy ? (' · ' + h.publishedBy) : '';
          var note = h.notes ? String(h.notes).replace(/[<>&]/g, '') : '';
          var isCur = Boolean(rel && rel.version && h.version === rel.version);
          return '<div class="release-hist-item"><strong>' + String(h.version || '').replace(/[<>&]/g, '') +
            '</strong> ' + when + by + (isCur ? ' · 当前版本' : '') + (note ? '<br>' + note : '') + '</div>';
        }).join('');
      }
    }
  }

  function loadReleaseState() {
    return api('/api/release/latest').then(function (data) {
      renderRelease(data);
      return data;
    }).catch(function () {
      renderRelease(null);
      return null;
    });
  }

  function pickFile() {
    var input = $('release-file');
    if (input) input.click();
  }

  function onFileChosen() {
    var input = $('release-file');
    var f = input && input.files && input.files[0];
    if (!f) return;
    if (!/\.exe$/i.test(f.name)) {
      toast('请选择 .exe 安装包', 'bad');
      input.value = '';
      return;
    }
    pickedFile = f;
    var nameEl = $('release-file-name');
    if (nameEl) nameEl.value = f.name + '（' + fmtSize(f.size) + '）';
    var vEl = $('release-version');
    if (vEl && !vEl.value.trim()) {
      var m = f.name.match(/(\d+\.\d+(?:\.\d+)*)/);
      if (m) vEl.value = m[1];
    }
    setReleaseProgress('');
  }

  function uploadRelease() {
    if (uploading) return;
    if (!releaseState || releaseState.canPublish !== true) {
      toast('当前账号没有发布权限', 'bad');
      return;
    }
    if (!pickedFile) {
      toast('请先选择要上传的 exe 文件', 'bad');
      return;
    }
    var version = $('release-version') ? $('release-version').value.trim() : '';
    if (!VER_RE.test(version)) {
      toast('版本号只能用字母、数字、点、下划线、短横线（1-40 位）', 'bad');
      return;
    }
    var notes = $('release-notes') ? $('release-notes').value.trim().slice(0, 2000) : '';
    var btn = $('btn-release-upload');
    if (btn) btn.disabled = true;
    uploading = true;
    setReleaseProgress('正在上传 0%…');

    var url = '/api/release/publish?version=' + encodeURIComponent(version) +
      '&notes=' + encodeURIComponent(notes) +
      '&fileName=' + encodeURIComponent(pickedFile.name);
    var xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.timeout = 600000;
    xhr.upload.onprogress = function (e) {
      if (e.lengthComputable && e.total) {
        var pct = Math.round((e.loaded / e.total) * 100);
        setReleaseProgress('正在上传 ' + pct + '%…（' + fmtSize(e.loaded) + ' / ' + fmtSize(e.total) + '）');
      }
    };
    xhr.onload = function () {
      uploading = false;
      if (btn) btn.disabled = false;
      var data = {};
      try { data = JSON.parse(xhr.responseText || '{}'); } catch (e) {}
      if (xhr.status >= 200 && xhr.status < 300 && data.ok) {
        if (data.skipped) {
          var skippedMsg = data.message || ('云端已经是当前版本，不用重复发布');
          setReleaseProgress(skippedMsg, 'ok');
          toast(skippedMsg, 'ok');
        } else if (data.cloud === false) {
          setReleaseProgress('已发到本机，但没写进云端：' + (data.error || '云端未连接'), 'bad');
          toast('上传成功但云端没写入，请检查云同步', 'bad');
        } else {
          setReleaseProgress('发布成功：' + version, 'ok');
          toast('新版本 ' + version + ' 已发布', 'ok');
        }
        pickedFile = null;
        var nameEl = $('release-file-name');
        if (nameEl) nameEl.value = '';
        var input = $('release-file');
        if (input) input.value = '';
        var notesEl = $('release-notes');
        if (notesEl) notesEl.value = '';
        loadReleaseState();
      } else {
        var msg = (data && data.error) || ('HTTP ' + xhr.status);
        setReleaseProgress('发布失败：' + msg, 'bad');
        toast('发布失败：' + msg, 'bad');
      }
    };
    xhr.onerror = function () {
      uploading = false;
      if (btn) btn.disabled = false;
      setReleaseProgress('发布失败：网络错误，请重试', 'bad');
    };
    xhr.ontimeout = function () {
      uploading = false;
      if (btn) btn.disabled = false;
      setReleaseProgress('发布超时，请重试（安装包较大时网络要稳）', 'bad');
    };
    xhr.send(pickedFile);
  }

  // 刷新前先把未保存内容落盘：推产品画布（PUSH）和「我的画布」（CVProject）都会拦 beforeunload，
  // 不先存就会弹 Chromium 的「重新加载应用? 你所做的更改可能未保存」——点取消卡死，点确认丢改动。
  function flushLocal() {
    var jobs = [];
    try {
      if (window.PUSH && typeof window.PUSH.saveNow === 'function' &&
          (!window.PUSH.isDirty || window.PUSH.isDirty())) {
        jobs.push(Promise.resolve(window.PUSH.saveNow()).catch(function () { return false; }));
      }
    } catch (e) {}
    if (!jobs.length) return Promise.resolve(true);
    // 保存再慢也不能把刷新卡住：最多等 2.5 秒
    return new Promise(function (resolve) {
      var done = false;
      function finish() { if (done) return; done = true; resolve(true); }
      setTimeout(finish, 2500);
      Promise.all(jobs).then(finish, finish);
    });
  }

  function reloadNow(delay) {
    flushLocal().then(function () {
      setTimeout(function () { location.reload(); }, typeof delay === 'number' ? delay : 60);
      // 万一刷新被 Chromium 的确认框取消了，也要把界面恢复成可用状态，不能一直卡在「连接中…」
      setTimeout(function () {
        lock(false);
        setMsg('云同步已连接。界面没有自动刷新的话，请按 Ctrl+R 手动刷新一次。', 'ok');
      }, 5000);
    });
  }

  function reloadSoon(reason) {
    if (reason) setMsg(reason + ' 正在刷新页面…', 'ok');
    reloadNow(60);
  }

  function save() {
    if (busy) return;
    var account = isAccount(view);
    var payload = buildPayload();
    if (!account) {
      var hasId = Boolean(payload.ALIYUN_ACCESS_KEY_ID) || Boolean(view && view.accessKeyId);
      var hasSecret = Boolean(payload.ALIYUN_ACCESS_KEY_SECRET) || Boolean(view && view.hasSecret);
      if (!hasId) { toast('请填写 AccessKey ID', 'error'); if ($('cl-ak-id')) $('cl-ak-id').focus(); return; }
      if (!hasSecret) { toast('请填写 AccessKey Secret', 'error'); if ($('cl-ak-secret')) $('cl-ak-secret').focus(); return; }
    }

    lock(true);
    setMsg('正在保存配置…');
    // 账号模式下配置本来就不存在本机，跳过写配置直接验证身份
    var step = account
      ? Promise.resolve({ view: view || {} })
      : api('/api/cloud/config', { method: 'POST', body: payload });
    step.then(function (out) {
      applyView(out.view);
      setMsg(account ? '正在验证博道咪账号…' : '正在检测 Tablestore 与 OSS 连通性…');
      return api('/api/cloud/test', { method: 'POST' });
    }).then(function (t) {
      if (t && t.mode === 'account') {
        var who = (t.account && (t.account.nickname || t.account.name || t.account.memberId)) || '当前账号';
        setMsg('账号已验证：' + who + '。正在同步数据…');
      } else {
        setMsg('连接正常：数据表 ' + (t.tablestore && t.tablestore.table) + '，Bucket ' + (t.oss && t.oss.bucket) + '。正在同步数据…');
      }
      return api('/api/cloud/bootstrap', { method: 'POST' });
    }).then(function (out) {
      var wasDown = wasOffline;
      wasOffline = false;
      if (wasDown) {
        // 之前处于离线态，这次连上了：重载一次，让自动同步从干净状态起步
        setMsg('已连接云同步，正在载入共享数据…', 'ok');
        reloadNow(120);
        return;
      }
      var pushed = (out.migrated && out.migrated.pushed) || 0;
      var pulled = (out.migrated && out.migrated.pulled) || 0;
      var failed = (out.migrated && out.migrated.failed) || 0;
      var imgs = imgCount(out.imgs);
      renderPills(view, out.store);
      lock(false);
      if (failed > 0) {
        var note = bootNote(out.store);
        setMsg(note ? note.text : ('已上传 ' + pushed + ' 份，但有 ' + failed + ' 份推送失败。'), 'bad');
        toast('首次上云有 ' + failed + ' 份没推上去', 'error');
        refreshStatus(true);
      } else if (pushed + pulled + imgs > 0) {
        toast('云同步已连接：上传 ' + pushed + ' 份、拉取 ' + pulled + ' 份、图片 ' + imgs + ' 张', 'ok');
        reloadSoon('已连接云端并完成首轮同步，');
      } else {
        var empty = bootNote(out.store);
        if (empty) {
          setMsg(empty.text, empty.kind);
          toast('云同步已连接，但云端还没有你的数据', 'error');
        } else {
          setMsg('云同步已连接，本机数据已全部在云端。', 'ok');
          toast('云同步已连接', 'ok');
        }
        refreshStatus(true);
      }
    }).catch(function (e) {
      lock(false);
      var extra = e.data && e.data.missing && e.data.missing.length ? ('（缺少：' + e.data.missing.join('、') + '）') : '';
      setMsg('连接失败：' + e.message + extra, 'bad');
      toast('连接失败：' + e.message, 'error');
    });
  }

  function pull() {
    if (busy) return;
    if (view && !view.ready) {
      toast(isAccount(view) ? '账号尚未连接，请重新登录博道咪后再试' : '请先填写 AccessKey 并连接云同步', 'error');
      return;
    }
    lock(true);
    setMsg('正在拉取云端更新（含图片，稍等片刻）…');
    api('/api/cloud/pull?full=1', { method: 'POST' }).then(function (out) {
      if (out.ok === false) {
        lock(false);
        setMsg('云同步未启用，无法拉取：' + (out.reason || 'unknown'), 'bad');
        toast('云同步未启用', 'error');
        return;
      }
      var changed = (out.changed && out.changed.length) || 0;
      var removed = (out.removed && out.removed.length) || 0;
      var imgs = imgCount(out.imgs);
      var imgsGone = imgRemoved(out.imgs);
      renderPills(view, out.store);
      lock(false);
      pending = null;
      if (changed + removed + imgs + imgsGone > 0) {
        var parts = [];
        if (changed) parts.push('更新 ' + changed + ' 份文档');
        if (removed) parts.push('删除 ' + removed + ' 份文档');
        if (imgs) parts.push('拉取 ' + imgs + ' 张图片');
        if (imgsGone) parts.push('删除 ' + imgsGone + ' 张图片');
        var text = parts.join('、');
        toast('已同步：' + text, 'ok');
        refreshInPlace((out.changed || []).concat(out.removed || []), true);
      } else {
        setMsg('云端没有新的更新，本机已是最新。', 'ok');
        toast('云端没有新的更新', 'ok');
      }
    }).catch(function (e) {
      lock(false);
      setMsg('拉取失败：' + e.message, 'bad');
      toast('拉取失败：' + e.message, 'error');
    });
  }

  /* 未连接云同步时的顶部提示条：不拦操作，只提醒「现在的改动不会同步给同事」，
     并给一个「连接 / 重试」入口。后台按 8s→60s 退避自动重连，连上自动收起。 */
  function ensureBanner() {
    if (bannerEl && document.body.contains(bannerEl)) return bannerEl;
    bannerEl = document.createElement('div');
    bannerEl.className = 'cloud-banner';
    bannerEl.hidden = true;
    document.body.appendChild(bannerEl);
    return bannerEl;
  }

  function showBanner(text) {
    var el = ensureBanner();
    el.innerHTML = '';
    var label = document.createElement('span');
    label.className = 'cloud-banner-text';
    label.textContent = text;
    el.appendChild(label);
    var go = document.createElement('button');
    go.type = 'button';
    go.className = 'cloud-banner-btn';
    go.textContent = '连接 / 重试';
    go.onclick = function () { open(); };
    el.appendChild(go);
    el.hidden = false;
  }

  function hideBanner() {
    if (bannerEl) bannerEl.hidden = true;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  }

  function scheduleRetry() {
    if (retryTimer) return;
    retryTimer = setTimeout(function () {
      retryTimer = null;
      probe().then(function (ok) {
        if (ok) return;
        retryDelay = Math.min(Math.round(retryDelay * 1.6), RETRY_MAX);
        scheduleRetry();
      });
    }, retryDelay);
  }

  function online() {
    hideBanner();
    retryDelay = RETRY_MIN;
    wasOffline = false;
    setMsg('云同步已连接', 'ok');
    startPoll();
  }

  function offline(reason) {
    wasOffline = true;
    showBanner(reason);
    scheduleRetry();
  }

  function fail(reason) {
    lastFailReason = reason;
    if (startupGrace) { wasOffline = true; return; }
    offline(reason);
  }

  // 真正「能不能用云」只有一条标准：配置齐备 + 云端接口确实响应
  function probe() {
    return refreshStatus(true).then(function (data) {
      var cfg = data && data.config;
      if (!cfg) {
        fail('云同步状态读取失败，点「连接 / 重试」再试一次。');
        return false;
      }
      if (!cfg.ready) {
        // 本机单机：从未配置过云端，也不显示「云同步没连接」的常驻横幅，
        // 避免横幅压住顶栏和标签页；用户想用云同步时点按钮配置即可。
        if (!cfg.cloudError && isLocalOnly(cfg)) {
          localOnlyMode = true;
          hideBanner();
          return false;
        }
        if (cfg.cloudError) {
          fail('云同步没连上：' + cfg.cloudError + '。在博道咪里登录账号后重开工作台，或点「连接 / 重试」。');
        } else if (isAccount(cfg)) {
          fail('博道咪账号会话已失效，请在博道咪里重新登录后点「连接 / 重试」。');
        } else {
          fail('云同步还没连接：现在的修改只留在本机，同事看不到。点「连接 / 重试」完成连接。');
        }
        return false;
      }
      localOnlyMode = false;
      return api('/api/cloud/test', { method: 'POST' }).then(function () {
        online();
        return true;
      }).catch(function (e) {
        fail('云端响应慢了一点（' + (e.message || e) + '），正在自动重试；这期间的修改先存在本机，连上后自动补传。');
        return false;
      });
    }).catch(function (e) {
      fail('读取云同步状态失败：' + (e.message || e));
      return false;
    });
  }

  function open() {
    modal.hidden = false;
    setMsg('');
    refreshStatus(false);
    loadReleaseState();
    if (!isAccount(view) && $('cl-ak-id')) $('cl-ak-id').focus();
  }

  function close() {
    modal.hidden = true;
    try { localStorage.removeItem('li_cloud_prompt_seen'); } catch (e) {}
  }

  // 启动检查：连不上就挂提示条 + 后台自动重连，绝不锁死界面。
  // 先静默重试几次（0s → 1.2s → 2.5s）：刚刷新时账号服务可能还在忙，别一上来就说「没连接」。
  function startup() {
    setMsg('正在验证云端连接…');
    var delays = [0, 1200, 2500];
    var i = 0;
    return new Promise(function (resolve) {
      function step() {
        startupGrace = i < delays.length - 1;
        probe().then(function (ok) {
          if (ok) {
            startupGrace = false;
            resolve(true);
            return;
          }
          i += 1;
          if (i >= delays.length) {
            startupGrace = false;
            if (localOnlyMode) {
              hideBanner();
              resolve(false);
              return;
            }
            offline(lastFailReason || '云同步暂时没连上，正在自动重试。');
            resolve(false);
            return;
          }
          setMsg('正在重新验证云端连接…');
          setTimeout(step, delays[i]);
        });
      }
      step();
    });
  }

  if (btnOpen) btnOpen.onclick = open;
  // 同步失败时右上角的胶囊可以点开：先弹一条提示，再打开云同步弹窗看完整原因。
  if (pillStore) {
    pillStore.addEventListener('click', function () {
      if (!lastStoreError) return;
      toast('同步异常：' + lastStoreError, 'bad');
      open();
    });
  }
  if ($('btn-close-cloud')) $('btn-close-cloud').onclick = close;
  if (btnSave) btnSave.onclick = save;
  if (btnPull) btnPull.onclick = pull;
  if ($('btn-release-pick')) $('btn-release-pick').onclick = pickFile;
  if ($('release-file')) $('release-file').onchange = onFileChosen;
  if ($('btn-release-upload')) $('btn-release-upload').onclick = uploadRelease;
  if ($('cl-toggle-secret')) {
    $('cl-toggle-secret').onclick = function () {
      var i = $('cl-ak-secret');
      var b = $('cl-toggle-secret');
      if (!i) return;
      i.type = i.type === 'password' ? 'text' : 'password';
      b.textContent = i.type === 'password' ? '显' : '隐';
    };
  }
  modal.addEventListener('click', function (e) { if (e.target === modal) close(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !modal.hidden) close(); });

  window.CloudSetup = { open: open, close: close, refreshStatus: refreshStatus, locked: function () { return wasOffline; } };

  /* ---------------- 自动同步：探测到云端更新后自动应用 ---------------- */

  // 页面可见时以 SSE 增量推送为主；60 秒轮询只做断线兜底。
  // 页面隐藏后停掉 SSE 和轮询，切回来立即补一次，不让人不看的时候还在后台读云。
  var POLL_MS = 60000;
  var FULL_MS = 600000;           // 图片全量兜底从 3 分钟放宽到 10 分钟，图片索引变化仍会立即触发
  var PUSH_DOC_KEY = 'data/push/push-data.json';

  var timer = null;
  var polling = false;
  var applying = false;
  var tick = 0;
  var lastFullAt = 0;
  var wantFull = false;
  var pollTimer = null;
  var es = null;
  var esRetry = null;
  var pending = null;             // 已拉到本机、但页面还没刷新的更新

  // 云端更新一律静默应用：正忙（弹窗 / 编辑中 / 有未保存改动）就先记着，
  // 空闲后自动应用，不弹任何提示条，避免打断用户正在做的事
  var deferTimer = null;
  function defer() {
    if (deferTimer) return;
    deferTimer = setTimeout(function () {
      deferTimer = null;
      applyPending(false);
    }, 2500);
  }

  function overlayOpen() {
    var list = document.querySelectorAll('.ai-modal, .modal, .cm-modal, .cw-studio-mask, .dc-export-modal, .guide');
    for (var i = 0; i < list.length; i += 1) {
      var o = list[i];
      if (o.hasAttribute('hidden')) continue;
      if (window.getComputedStyle && window.getComputedStyle(o).display === 'none') continue;
      return true;
    }
    return false;
  }

  function editingContent() {
    var ae = document.activeElement;
    if (!ae) return false;
    if (ae.isContentEditable) return true;
    var tag = (ae.tagName || '').toLowerCase();
    if (tag === 'textarea' || tag === 'select') return true;
    if (tag === 'input') {
      var t = (ae.type || 'text').toLowerCase();
      if (t === 'button' || t === 'submit' || t === 'reset' || t === 'checkbox' ||
          t === 'radio' || t === 'file' || t === 'range' || t === 'color') return false;
      return true;
    }
    return false;
  }

  function pushDirty() {
    return Boolean(window.PUSH && typeof window.PUSH.isDirty === 'function' && window.PUSH.isDirty());
  }

  // 有未保存的推产品画布，且这次云端更新的正是它 —— 先保住本机改动，
  // 等画布保存完（不再是脏数据）再静默应用云端版本，绝不覆盖未保存内容
  function pushConflict() {
    return pushDirty() && Boolean(pending && (pending.keys || []).indexOf(PUSH_DOC_KEY) >= 0);
  }

  /* 当前正在看的视图。正在看的这一页绝不就地重绘：列表重排、滚动归零，
     看起来就是「界面在晃」。先记下来，等切到别的页面再静默刷新。 */
  function activeView() {
    var v = document.querySelector('.view.on');
    return v ? String(v.id || '').replace(/^view-/, '') : '';
  }

  function scopeVisible(scope) {
    if (document.hidden) return false;
    var cur = activeView();
    if (scope === 'complib') return cur === 'push' || cur === 'assets';
    return cur === scope;
  }

  var staleJobs = {};   // 正在看、暂时不能刷新的面板

  function tryRun(fn) {
    try {
      var p = fn();
      if (p && typeof p.catch === 'function') p.catch(function () {});
    } catch (e) { /* 单个面板失败不影响其它面板 */ }
  }

  // 没在看的直接静默刷新；正在看的先挂起，离开这一页时再补
  function runScope(scope, fn) {
    if (!scopeVisible(scope)) { tryRun(fn); return; }
    staleJobs[scope] = fn;
  }

  // all=true 用于切换视图：刚切过去还没开始操作，这时候刷新不会打断什么
  function flushStale(all) {
    Object.keys(staleJobs).forEach(function (scope) {
      if (!all && scopeVisible(scope)) return;
      var fn = staleJobs[scope];
      delete staleJobs[scope];
      tryRun(fn);
    });
  }
  window.__cloudFlushStale = function () { flushStale(true); };
  document.addEventListener('visibilitychange', function () { if (!document.hidden) flushStale(false); });

  // 云端更新已经写进本机 store，这里只把受影响的面板就地重绘一次。
  // 绝不刷新页面：同事那边正在看/正在编辑的内容不能被打断。
  function refreshInPlace(keys, force) {
    var set = {};
    (keys || []).forEach(function (k) { if (k) set[String(k)] = true; });
    var list = Object.keys(set);
    if (!list.length) return;

    function hit(prefixes) {
      for (var i = 0; i < list.length; i += 1) {
        for (var j = 0; j < prefixes.length; j += 1) {
          if (list[i].indexOf(prefixes[j]) === 0) return true;
        }
      }
      return false;
    }
    // 手动「拉取云端更新」时不受「正在看就不刷」限制
    function apply(scope, fn) {
      if (force) tryRun(fn);
      else runScope(scope, fn);
    }

    if (hit(['chiying/']) && window.CY && typeof window.CY.load === 'function') {
      apply('chiying', function () { return window.CY.load(true); });
    }
    if (hit(['firstbuy/']) && window.FB && typeof window.FB.load === 'function') {
      apply('firstbuy', function () { return window.FB.load(true); });
    }
    if (hit(['community/']) && window.CM && typeof window.CM.reload === 'function') {
      apply('community', function () { return window.CM.reload(); });
    }
    if (hit(['assets/']) && window.AssetsView && typeof window.AssetsView.reload === 'function') {
      apply('assets', function () { return window.AssetsView.reload(); });
    }
    if (hit(['data/complib/'])) {
      if (window.CompLib && typeof window.CompLib.reload === 'function') {
        apply('complib', function () { return window.CompLib.reload(); });
      }
      if (window.CW && typeof window.CW.reload === 'function') {
        apply('charts', function () { return window.CW.reload(); });
      }
    }
    if (hit(['data/jielan/']) && window.ReferenceLibraryUI && typeof window.ReferenceLibraryUI.refresh === 'function') {
      apply('jielan', function () { return window.ReferenceLibraryUI.refresh(); });
    }
    if (hit(['data/push/']) && !pushDirty() && window.PUSH) {
      if (typeof window.PUSH.refreshQuiet === 'function') {
        apply('push', function () { return window.PUSH.refreshQuiet(); });
      } else if (typeof window.PUSH.load === 'function') {
        apply('push', function () { return window.PUSH.load(); });
      }
    }
    if (hit(['data/pscanvas/'])) {
      var psFrame = document.getElementById('psFrame');
      if (psFrame && psFrame.getAttribute('src') && !scopeVisible('pscanvas')) {
        setTimeout(function () {
          try { psFrame.contentWindow.location.reload(); } catch (e) { /* 忽略 */ }
        }, 120);
      }
    }
  }

  function applyPending(force) {
    if (!pending) return;
    if (applying) return;
    if (force && overlayOpen()) {
      var go = true;
      try { go = window.confirm('当前弹窗里有未保存的内容，立即应用云端更新，确定继续？'); } catch (e) { go = true; }
      if (!go) return;
    }
    if (pushConflict()) {
      defer();
      return;
    }
    if (!force && (overlayOpen() || editingContent())) {
      defer();
      return;
    }
    applying = true;
    var flush = (!pushDirty() || !window.PUSH || typeof window.PUSH.saveNow !== 'function')
      ? Promise.resolve(true)
      : window.PUSH.saveNow();
    Promise.resolve(flush).catch(function () { return false; }).then(function () {
      applying = false;
      if (!pending) return;
      if (pushConflict()) {
        defer();
        return;
      }
      if (!force && (overlayOpen() || editingContent())) {
        defer();
        return;
      }
      var keys = (pending.keys || []).slice();
      pending = null;
      refreshInPlace(keys);
    });
  }

  function poll() {
    // 页面在后台时不同步；切回前台会立即补一次，数据不会漏。
    if (document.hidden) return;
    if (polling || applying || !view || !view.ready) return;
    polling = true;
    tick += 1;
    var full = wantFull || Date.now() - lastFullAt > FULL_MS;
    wantFull = false;
    if (full) lastFullAt = Date.now();
    api('/api/cloud/pull' + (full ? '?full=1' : ''), { method: 'POST' }).then(function (out) {
      polling = false;
      if (!out || out.ok === false) return;
      if (out.store) renderPills(view, out.store);
      var changedKeys = out.changed || [];
      var changed = changedKeys.length;
      var removed = (out.removed && out.removed.length) || 0;
      var imgs = imgCount(out.imgs);
      var imgsGone = imgRemoved(out.imgs);
      if (changed || removed || imgs || imgsGone) {
        pending = {
          changed: changed,
          removed: removed,
          imgs: imgs,
          imgsGone: imgsGone,
          keys: changedKeys.concat(out.removed || []),
        };
      }
      if (pending) applyPending(false);
    }).catch(function () { polling = false; });
  }

  // 合并短时间内的多次触发，避免一次批量写入打出一串请求
  function schedulePoll(delay) {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = setTimeout(function () {
      pollTimer = null;
      poll();
    }, typeof delay === 'number' ? delay : 200);
  }

  // 服务端一探测到云端变化就通过 SSE 通知，收到即拉取，延迟约 2 秒
  function startEvents() {
    if (document.hidden || !window.EventSource || es) return;
    try {
      es = new EventSource('/api/cloud/watch');
    } catch (e) {
      es = null;
      return;
    }
    es.addEventListener('change', function (ev) {
      var data = null;
      try { data = JSON.parse(ev.data); } catch (e) { data = null; }
      if (data && data.imgs) wantFull = true;
      if (esRetry) { clearTimeout(esRetry); esRetry = null; }
      schedulePoll(150);
    });
    es.onerror = function () {
      if (document.hidden) return;
      // EventSource 自身会自动重连；这里额外补一次兜底拉取，防止断线期间漏掉更新
      if (esRetry) return;
      esRetry = setTimeout(function () {
        esRetry = null;
        poll();
      }, 8000);
    };
  }

  function stopEvents() {
    if (esRetry) { clearTimeout(esRetry); esRetry = null; }
    if (es) {
      try { es.close(); } catch (e) { /* 已经断开就不用管 */ }
      es = null;
    }
  }

  function startPoll() {
    startEvents();
    if (!timer && !document.hidden) timer = setInterval(poll, POLL_MS);
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        // 人不在看的时候不探测、不拉取；本地保存仍会正常上推，不丢数据。
        stopEvents();
        if (timer) { clearInterval(timer); timer = null; }
        return;
      }
      // 切回前台：先立即补齐后台期间的变化，再恢复 SSE 和低频兜底。
      startEvents();
      if (!timer) timer = setInterval(poll, POLL_MS);
      schedulePoll(200);
    });
    setTimeout(poll, 2500);
  }

  // 启动即校验：连不上只挂顶部提示条并后台自动重连，绝不卡住界面
  startup();
})();
