import { check } from './monitor.mjs';

const statePath = process.argv[2];
let browser;

function html(text) {
  return String(text ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

async function bilibiliList(page, address) {
  const cards = [];
  const seen = new Set();
  let finalPage;
  for (let number = 1; ; number++) {
    address.searchParams.set('page', number);
    const [response] = await Promise.all([
      page.waitForResponse(item => new URL(item.url()).pathname === '/api/campus/position/positionList'
        && item.request().method() === 'POST'
        && Number(item.request().postDataJSON()?.pageNum) === number, { timeout: 18000 }),
      page.goto(address.href, { waitUntil: 'commit', timeout: 18000 }),
    ]);
    const { code, data } = await response.json();
    if (code !== 0 || !Array.isArray(data?.list)) {
      throw new Error('B 站招聘列表未返回可读数据');
    }
    if (number === 1) {
      finalPage = data.pages;
      if (!Number.isInteger(finalPage) || finalPage < 1 || finalPage > 50) throw new Error('B 站列表页数异常');
    }
    let added = 0;
    for (const job of data.list) {
      const id = Number(job.id);
      if (!Number.isSafeInteger(id) || id <= 0 || seen.has(id)) continue;
      seen.add(id);
      added++;
      cards.push(`<a href="/campus/positions/${id}"><h3>${html(job.positionName)}</h3>${html(job.workLocation)} ${html(job.positionTypeName)}</a>`);
    }
    if (number > 1 && !added) throw new Error('B 站列表重复返回同一页');
    if (number >= finalPage) return cards.join('\n');
  }
}

async function getPage(url) {
  const address = new URL(url);
  if (address.hostname === 'talent.baidu.com') {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.text();
  }

  if (!browser) {
    const { chromium } = await import('./playwright/index.mjs');
    browser = await chromium.launch({ channel: 'msedge', headless: true, timeout: 12000 });
  }
  const page = await browser.newPage({ locale: 'zh-CN' });
  try {
    if (address.hostname === 'jobs.bilibili.com' && address.pathname === '/campus/positions') {
      return await bilibiliList(page, address);
    }
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 18000 });
    if (!response?.ok()) throw new Error(`HTTP ${response?.status() ?? '未知'}`);
    if (address.pathname === '/campus/position') {
      await page.locator('a[href^="/campus/position/"]').first().waitFor({ state: 'attached', timeout: 15000 });
    } else {
      await page.getByText('每周', { exact: false }).first().waitFor({ timeout: 10000 });
    }
    return await page.content();
  } finally {
    await page.context().close();
  }
}

try {
  const { successfulLists, status } = await check({ statePath, getPage, details: [] });
  console.log(JSON.stringify({ successfulLists, status }));
} finally {
  if (browser) await browser.close();
}
