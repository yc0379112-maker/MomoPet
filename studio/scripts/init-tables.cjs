#!/usr/bin/env node
// 云存储初始化自检：幂等建表 + Bucket 连通性检查 + 打印当前配置（密钥脱敏）。
// 用法：node scripts/init-tables.cjs

const cloud = require('../lib/db');

function line(text) {
  process.stdout.write(text + '\n');
}

(async () => {
  const view = cloud.config.publicView();
  line('配置文件：' + cloud.config.CONFIG_FILE);
  line('AccessKey ID：' + (view.accessKeyId || '（未填写）'));
  line('AccessKey Secret：' + (view.hasSecret ? '（已保存）' : '（未填写）'));
  line('Tablestore：' + (view.tsEndpoint || '（未填写）') + ' / 实例 ' + (view.tsInstance || '（未填写）'));
  line('数据表：' + cloud.tablestore.tableName());
  line('OSS：' + (view.ossRegion || '（未填写）') + ' / ' + (view.ossBucket || '（未填写）'));
  line('');

  if (!view.ready) {
    line('配置不完整，缺少：' + (view.missing || []).join('、'));
    line('请启动工作台，点右上角「云同步」填写，或直接编辑 ' + cloud.config.CONFIG_FILE);
    process.exit(1);
  }

  let ok = true;

  try {
    await cloud.tablestore.ensureTable();
    await cloud.tablestore.ping();
    line('[OK] Tablestore 就绪，数据表 ' + cloud.tablestore.tableName());
  } catch (e) {
    ok = false;
    line('[FAIL] Tablestore：' + String((e && e.message) || e));
    line('  排查：接入地址是否为 https://<实例名>.<地域>.ots.aliyuncs.com；实例是否在有效期内；RAM 子账号是否授予 AliyunOTSFullAccess。');
  }

  try {
    const os = await cloud.oss.ping();
    line('[OK] OSS 就绪，Bucket ' + os.bucket + '，访问域名 ' + os.base);
  } catch (e) {
    ok = false;
    line('[FAIL] OSS：' + String((e && e.message) || e));
    line('  排查：Bucket 是否已创建（地域需与 OSS 地域一致）；RAM 子账号是否授予 AliyunOSSFullAccess。Bucket 不会自动创建，请先在控制台创建。');
  }

  line('');
  line(ok ? '云存储自检通过。' : '云存储自检未通过，请按上面的提示修正。');
  process.exit(ok ? 0 : 1);
})().catch((e) => {
  line('自检异常：' + String((e && e.stack) || e));
  process.exit(1);
});
