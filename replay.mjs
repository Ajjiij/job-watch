import assert from 'node:assert/strict';

function compare(previous, current, minimumDays) {
  // A failed capture must not replace the last good baseline.
  if (current.status !== 'ok') return { baseline: previous, alerts: [] };
  if (!previous) return { baseline: current, alerts: [] };

  const byId = new Map(previous.jobs.map(job => [job.url, job]));
  const alerts = [];
  for (const job of current.jobs) {
    if (job.city !== '上海' || !job.relevant) continue;
    const before = byId.get(job.url);
    if (!before) {
      alerts.push({ type: '新岗位', title: job.title, url: job.url });
    } else if (Number.isInteger(before.days) && Number.isInteger(job.days)
      && before.days > minimumDays && job.days <= minimumDays) {
      alerts.push({
        type: '到岗要求已符合',
        title: job.title,
        url: job.url,
        before: before.requirement,
        after: job.requirement,
      });
    }
  }
  return { baseline: current, alerts };
}

// The links and baseline requirements come from public listings.
// The sequence and the later change to three days are simulated.
const bilibili = {
  title: 'AI互动产品实习生', city: '上海', relevant: true, days: 4,
  requirement: '每周到岗4天及以上',
  url: 'https://jobs.bilibili.com/campus/positions/31241',
};
const xiaohongshu = {
  title: '产品实习生（AI产品方向）', city: '上海', relevant: true, days: 4,
  requirement: '每周可实习4天以上',
  url: 'https://job.xiaohongshu.com/campus/position/23087',
};
const snapshot = (...jobs) => ({ status: 'ok', jobs });
const first = snapshot(bilibili);
const both = snapshot(bilibili, xiaohongshu);
const revised = { ...bilibili, days: 3, requirement: '每周到岗3天及以上' };
const cases = [
  ['首次建立基线', null, first, []],
  ['匹配新岗位出现', first, both, ['新岗位']],
  ['岗位顺序变化', both, snapshot(xiaohongshu, bilibili), []],
  ['页面抓取失败', both, { status: 'error' }, []],
  ['新岗位不符合订阅', first, snapshot(bilibili, { ...xiaohongshu, city: '北京' }), []],
  ['到岗要求变为符合', both, snapshot(revised, xiaohongshu), ['到岗要求已符合']],
];

for (const [name, previous, current, expected] of cases) {
  const result = compare(previous, current, 3);
  assert.deepEqual(result.alerts.map(alert => alert.type), expected, name);
  assert.equal(result.baseline, current.status === 'ok' ? current : previous, name);
  console.log(`${name} ✓`, ...result.alerts.map(alert => JSON.stringify(alert)));
}
