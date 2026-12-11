import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { changeDetection, check, readList } from './monitor.mjs';

const root = await mkdtemp(join(tmpdir(), 'job-watch-'));
const statePath = join(root, 'state.json');
const list = { name: 'B 站样例', url: 'https://jobs.bilibili.com/campus/positions', path: /^\/campus\/positions\/\d+$/ };
const detail = { name: 'B 站详情样例', url: `${list.url}/31241` };
const card = (id, city = '上海') => `<a href="/campus/positions/${id}?type=0"><h3>AI互动产品实习生</h3>${city}</a>`;
const scan = (listing, requirement) => check({
  statePath, lists: [list], details: [detail],
  getPage: async url => url === list.url ? listing : requirement,
});

try {
  assert.deepEqual((await scan(card(31241), '每周到岗4天及以上')).alerts, []);
  const validBaseline = JSON.parse(await readFile(statePath, 'utf8'));
  const failure = await scan('<div>暂时无法加载</div>', '<div>请刷新</div>');
  assert.deepEqual(failure.alerts, []);
  assert.deepEqual(JSON.parse(await readFile(statePath, 'utf8')), validBaseline);

  const recovered = await scan(card(31241) + card(12345) + card(67890, '北京'), '每周至少三天');
  assert.deepEqual(recovered.alerts.map(alert => alert.type), ['匹配新岗', '到岗要求现已符合']);
  assert.equal(recovered.alerts[0].url, `${list.url}/12345`);
  assert.equal(recovered.alerts[1].before, '每周到岗4天及以上');
  assert.equal(recovered.alerts[1].after, '每周至少三天');
  assert.deepEqual((await scan(card(12345) + card(31241), '每周至少三天')).alerts, []);
  assert.equal(JSON.parse(await readFile(statePath, 'utf8')).alerts.length, 2);
  const baidu = { postId: '46424e9a-dc51-418c-a370-269aad713d59', name: '视频Agent产品经理实习生', workPlace: '上海市', projectType: '日常实习项目' };
  const embedded = JSON.stringify({ listData: { listDetailData: [baidu] } }).replace(/}$/, ',"optional":undefined}');
  const parsed = readList(`<script>window.__INITIAL_DATA__=${embedded};window.prefix="/jobs";</script>`, { url: 'https://talent.baidu.com/jobs/list?recruitType=INTERN' });
  assert.equal(Object.values(parsed)[0].relevant, true);

  const realFetch = globalThis.fetch;
  try {
    const calls = [];
    globalThis.fetch = async (url, options) => {
      const path = new URL(url).pathname;
      calls.push(path);
      assert.equal(options.headers['x-api-key'], 'test-key');
      if (path === '/api/v1/watch') {
        return Response.json({ 'watch-id': { url: detail.url, last_error: false } });
      }
      assert.equal(new URL(url).search, '?html=1');
      return new Response('每周至少三天');
    };
    const snapshot = changeDetection('http://mock.test', 'test-key');
    assert.equal(await snapshot(detail.url), '每周至少三天');
    assert.deepEqual(calls, ['/api/v1/watch', '/api/v1/watch/watch-id/history/latest']);
  } finally {
    globalThis.fetch = realFetch;
  }
  console.log('验证通过：首次建档、失败恢复、匹配、变更原文、去重、提醒持久化、百度列表解析、ChangeDetection.io 快照接口模拟。');
} finally {
  await rm(statePath, { force: true });
  await rmdir(root);
}
