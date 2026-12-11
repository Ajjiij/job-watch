import sys
from html import escape
from urllib.parse import parse_qs, urlencode, urlsplit, urlunsplit

from playwright.sync_api import TimeoutError as PlaywrightTimeout
from playwright.sync_api import sync_playwright


def bilibili_jobs(page, url):
    parts = urlsplit(url)
    query = parse_qs(parts.query)
    cards = []
    page_number = 1
    while True:
        query["page"] = [str(page_number)]
        page_url = urlunsplit(parts._replace(query=urlencode(query, doseq=True)))
        with page.expect_response(
            lambda response: response.url.endswith("/api/campus/position/positionList"),
            timeout=15_000,
        ) as result:
            page.goto(page_url, wait_until="domcontentloaded", timeout=15_000)
        payload = result.value.json()
        if payload.get("code") != 0 or not isinstance(payload.get("data", {}).get("list"), list):
            raise RuntimeError("B 站公开招聘列表返回异常")
        data = payload["data"]
        for job in data["list"]:
            identifier = int(job["id"])
            title = escape(job["positionName"])
            metadata = escape(f'{job["workLocation"]} {job["positionTypeName"]}')
            cards.append(f'<a href="/campus/positions/{identifier}"><h3>{title}</h3>{metadata}</a>')
        if page_number >= data["pages"]:
            return "\n".join(cards)
        page_number += 1


def render(url, ready_text):
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel="msedge", headless=True)
        try:
            page = browser.new_page(locale="zh-CN")
            address = urlsplit(url)
            if address.hostname == "jobs.bilibili.com" and address.path == "/campus/positions":
                return bilibili_jobs(page, url)
            response = page.goto(url, wait_until="domcontentloaded", timeout=20_000)
            if response is None or not response.ok:
                raise RuntimeError(f"公开招聘页返回 HTTP {response.status if response else '未知'}")
            try:
                if address.hostname == "job.xiaohongshu.com" and address.path == "/campus/position":
                    page.locator('a[href^="/campus/position/"]').first.wait_for(state="attached", timeout=15_000)
                else:
                    page.get_by_text(ready_text, exact=False).first.wait_for(timeout=10_000)
            except PlaywrightTimeout:
                if not page.locator("body").inner_text().strip():
                    raise RuntimeError("招聘页渲染后没有正文") from None
            return page.content()
        finally:
            browser.close()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    print(render(*sys.argv[1:]))
