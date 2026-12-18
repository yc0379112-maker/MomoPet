// 把用户在“人工处理”期间的真实操作（点击/输入/下拉）转换为流程步骤，用于替换执行失败的那一步
const store = require('./store');

// 文本含这些词的点击视为提交/确认类动作，下次运行会再次弹窗确认
const SUBMIT_TEXT = /(提交|发布|保存|确认|确定|支付|付款|下单|发送|授权|登录|注册|申请|删除|上传|同意)/;

function eventsToSteps(events) {
  const out = [];
  const list = Array.isArray(events) ? events.slice(0, 80) : [];
  let lastTypeKey = '';
  for (const ev of list) {
    if (!ev || typeof ev !== 'object') continue;
    const kind = String(ev.kind || '');
    const text = String(ev.text || '').trim().slice(0, 60);
    const selector = String(ev.selector || '').trim().slice(0, 200);
    const placeholder = String(ev.placeholder || '').trim().slice(0, 60);
    const value = String(ev.value || '').trim().slice(0, 500);
    const mk = (o) => Object.assign({
      id: store.newId('s-'), value: '', waitFor: '', verify: '', confirm: false, timeoutMs: 15000, learned: true,
    }, o);

    if (kind === 'click') {
      if (!text && !selector) continue;
      const isSubmit = SUBMIT_TEXT.test(text);
      const prev = out[out.length - 1];
      if (prev && prev.action === (isSubmit ? 'submit' : 'click') && prev.target.text === text && prev.target.selector === selector) continue;
      out.push(mk({
        action: isSubmit ? 'submit' : 'click',
        label: '人工补充：点击「' + (text || selector) + '」',
        target: { text, selector, placeholder: '', index: 0 },
        confirm: isSubmit,
      }));
      lastTypeKey = '';
    } else if (kind === 'type') {
      if (!value) continue;
      const key = selector || placeholder || text || 'input';
      const prev = out[out.length - 1];
      if (lastTypeKey === 'type:' + key && prev && prev.action === 'type') { prev.value = value; continue; }
      out.push(mk({
        action: 'type',
        label: '人工补充：填写「' + (text || placeholder || selector || '输入框') + '」',
        target: { text, selector, placeholder, index: 0 },
        value,
      }));
      lastTypeKey = 'type:' + key;
    } else if (kind === 'select') {
      if (!value) continue;
      const prev = out[out.length - 1];
      if (prev && prev.action === 'select' && prev.target.text === text && prev.target.selector === selector && prev.value === value) continue;
      out.push(mk({
        action: 'select',
        label: '人工补充：选择「' + value.slice(0, 30) + '」',
        target: { text, selector, placeholder: '', index: 0 },
        value,
      }));
      lastTypeKey = '';
    }
  }
  return out.slice(0, 30);
}

module.exports = { eventsToSteps, SUBMIT_TEXT };
