import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const project = fileURLToPath(new URL('./', import.meta.url));

const sources = [
  { name: '哔哩哔哩', url: 'https://jobs.bilibili.com/campus/positions?name=AI&page=1&type=0', path: /^\/campus\/positions\/\d+\/?$/ },
  { name: '小红书', url: 'https://job.xiaohongshu.com/campus/position?referer_code=F28SHNWNHRZL', path: /^\/campus\/position\/\d+\/?$/ },
  { name: '百度', url: 'https://talent.baidu.com/jobs/list?recruitType=INTERN' },
];
const knownDetails = [
  { name: '哔哩哔哩 · 到岗要求', url: 'https://jobs.bilibili.com/campus/positions/31241' },
  { name: '小红书 · 到岗要求', url: 'https://job.xiaohongshu.com/campus/position/23087' },
];

function plainText(html) {
  return html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;|&#160;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ').trim();
}

function matchesSubscription(title, evidence) {
  return /\b(?:AI|AIGC|Agent)\b|大模型|智能体|人工智能/i.test(title)
    && /产品/.test(title) && !/工程师|研发|产品设计师|达人营销/.test(title)
    && /实习|校招|校园招聘/.test(evidence) && /上海/.test(evidence);
}

function baiduJobs(html, origin) {
  const state = html.match(/window\.__INITIAL_DATA__\s*=\s*([\s\S]*?);\s*window\.prefix\s*=/);
  if (!state) throw new Error('百度列表中缺少公开职位数据');
  // The page assigns a JavaScript literal with undefined values to its SSR state.
  // Normalize only unquoted tokens so the page data is never evaluated as code.
  const json = state[1].replace(/"(?:\\.|[^"\\])*"|\bundefined\b/gs, token => token === 'undefined' ? 'null' : token);
  const jobs = JSON.parse(json).listData?.listDetailData;
  if (!Array.isArray(jobs) || !jobs.length) throw new Error('百度列表为空或返回结构已变化');
  return Object.fromEntries(jobs.map(job => {
    if (!/^[\da-f-]{36}$/i.test(job.postId) || typeof job.name !== 'string') throw new Error('百度职位 ID 或标题缺失');
    const url = `${origin}/jobs/detail/INTERN/${job.postId}`;
    const evidence = `${job.name} ${job.workPlace ?? ''} ${job.projectType ?? ''}`;
    return [url, { title: job.name, url, evidence, relevant: matchesSubscription(job.name, evidence) }];
  }));
}

export function readList(html, source) {
  const origin = new URL(source.url).origin;
  if (origin === 'https://talent.baidu.com') return baiduJobs(html, origin);
  const jobs = new Map();
  for (const match of html.matchAll(/<a\b[^>]*\bhref\s*=\s*(['"])(.*?)\1[^>]*>([\s\S]*?)<\/a\s*>/gi)) {
    let url;
    try { url = new URL(match[2].replace(/&amp;/g, '&'), source.url); } catch { continue; }
    if (url.origin !== origin || !source.path.test(url.pathname)) continue;
    const evidence = plainText(match[3]);
    if (!evidence) continue;
    const heading = match[3].match(/<h[1-6]\b[^>]*>([\s\S]*?)<\/h[1-6]>/i);
    const title = heading ? plainText(heading[1]) : evidence.split(/上海|北京|深圳|杭州|广州|武汉|成都/)[0].trim();
    const key = `${origin}${url.pathname.replace(/\/$/, '')}`;
    const relevant = matchesSubscription(title, evidence);
    // Several links for the same job can appear in a card. Keep the most informative one.
    const saved = jobs.get(key);
    if (!saved || (relevant && !saved.relevant) || (relevant === saved.relevant && evidence.length > saved.evidence.length)) {
      jobs.set(key, { title, url: key, evidence, relevant });
    }
  }
  if (!jobs.size) throw new Error('页面没有可识别的岗位链接，保留上次有效记录');
  return Object.fromEntries(jobs);
}

export function readRequirement(html) {
  const text = plainText(html);
  const match = text.match(/每周\s*(?:(?:至少|不少于)\s*)?(?:可实习|到岗|出勤|实习|工作)?\s*(?:(?:至少|不少于)\s*)?([1-7一二三四五六七])\s*(?:[至到~～—-]\s*[1-7一二三四五六七]\s*)?天(?:\s*(?:及以上|以上))?/);
  if (!match) throw new Error('页面没有可核对的每周到岗要求，保留上次有效记录');
  return { days: Number(match[1]) || '一二三四五六七'.indexOf(match[1]) + 1, evidence: match[0] };
}

async function request(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
}

export function changeDetection(base, key) {
  const api = `${base.replace(/\/$/, '')}/api/v1`;
  const headers = { 'x-api-key': key };
  async function watch(url) {
    const entries = await (await request(`${api}/watch`, { headers })).json();
    const existing = Object.entries(entries).find(([, item]) => item.url === url);
    if (existing) {
      if (existing[1].last_error) throw new Error('ChangeDetection.io 最近一次抓取失败');
      return existing[0];
    }
    await request(`${api}/watch`, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, tag: 'job-watch', notification_muted: true }),
    });
    throw new Error('已创建监测项，等待 ChangeDetection.io 的首次抓取');
  }
  return async url => {
    const uuid = await watch(url);
    return (await request(`${api}/watch/${encodeURIComponent(uuid)}/history/latest?html=1`, { headers })).text();
  };
}

async function browserPage(url) {
  const detail = knownDetails.some(source => source.url === url);
  const { stdout } = await run(process.env.JOB_WATCH_PYTHON, [resolve(project, 'browser_page.py'), url, detail ? '每周' : '实习生'], {
    timeout: 90000, maxBuffer: 12 * 1024 * 1024, windowsHide: true,
  });
  return stdout;
}

export async function check({ statePath, getPage, lists = sources, details = knownDetails, availableDays = 3 }) {
  const state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : { lists: {}, details: {}, alerts: [] };
  const result = { alerts: [], status: [], successful: 0, successfulLists: 0 };
  for (const source of lists) {
    try {
      const current = readList(await getPage(source.url), source);
      const previous = state.lists[source.url];
      const seen = new Set(previous?.seen ?? []);
      for (const job of Object.values(current)) {
        if (previous && !seen.has(job.url) && job.relevant) result.alerts.push({ type: '匹配新岗', source: source.name, ...job });
        seen.add(job.url);
      }
      const matches = Object.values(current).filter(job => job.relevant);
      state.lists[source.url] = { seen: [...seen], matches };
      result.successful++;
      result.successfulLists++;
      result.status.push(`${source.name}：${Object.keys(current).length} 个可识别岗位，${matches.length} 个符合订阅${previous ? '' : '，已建立基线'}`);
    } catch (error) { result.status.push(`${source.name}：${error.cause?.code || error.message}`); }
  }
  for (const source of details) {
    try {
      const current = readRequirement(await getPage(source.url));
      const previous = state.details[source.url];
      if (previous && previous.days > availableDays && current.days <= availableDays) {
        result.alerts.push({ type: '到岗要求现已符合', source: source.name, url: source.url, before: previous.evidence, after: current.evidence });
      }
      state.details[source.url] = current;
      result.successful++;
      result.status.push(`${source.name}：${current.evidence}`);
    } catch (error) { result.status.push(`${source.name}：${error.cause?.code || error.message}`); }
  }
  if (!result.successful) return result;
  state.alerts.push(...result.alerts.map(alert => ({ at: new Date().toISOString(), ...alert })));
  const temporary = `${statePath}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(state, null, 2), 'utf8');
  renameSync(temporary, statePath);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const statePath = resolve(process.env.JOB_WATCH_STATE || resolve(project, 'state.json'));
  if (process.argv.includes('--show')) {
    const state = JSON.parse(readFileSync(statePath, 'utf8'));
    for (const [source, list] of Object.entries(state.lists)) {
      console.log(`\n${new URL(source).hostname} · 最近一次有效检查`);
      for (const job of list.matches ?? []) console.log(`${job.title}\n${job.url}`);
    }
    console.log(`\n已保存 ${state.alerts.length} 条提醒`);
    for (const alert of state.alerts) console.log(JSON.stringify(alert));
    process.exit(0);
  }
  const base = process.env.CHANGEDETECTION_URL;
  const key = process.env.CHANGEDETECTION_KEY;
  if (base && !key) throw new Error('请提供 CHANGEDETECTION_KEY');
  const snapshot = base && changeDetection(base, key);
  const getPage = async url => {
    const address = new URL(url);
    const bilibiliList = address.hostname === 'jobs.bilibili.com' && address.pathname === '/campus/positions';
    if (snapshot && !bilibiliList) return snapshot(url);
    if (address.hostname === 'talent.baidu.com') return (await request(url)).text();
    if (process.env.JOB_WATCH_PYTHON) return browserPage(url);
    return (await request(url)).text();
  };
  const interval = process.argv.includes('--loop') ? 3600000 : 0;
  do {
    const result = await check({ statePath, getPage });
    console.log(new Date().toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' }), ...result.status.map(line => `\n${line}`));
    for (const alert of result.alerts) console.log(JSON.stringify(alert));
    if (interval) await wait(interval);
    else if (!result.successful) process.exitCode = 1;
  } while (interval);
}
