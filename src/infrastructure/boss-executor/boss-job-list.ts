import type { BossJob, BossJobRead } from "../../domain/boss-search.js";

export type BossListWindow = {
  afterUrl?: string;
  previousUrls?: string[];
  advance?: { address: string; jobs: BossJob[] };
};

export function readBossJobList(options?: BossListWindow): {
  address: string;
  query: string;
  state: BossJobRead["state"];
  jobs: BossJob[];
  afterUrl?: string;
  atEnd?: boolean;
  advance?: "started" | "end" | "unsupported" | "stale";
} {
  const address = location.href;
  const query = new URL(address).searchParams.get("query") ?? "";
  const { result, visible } = {
    result(state: BossJobRead["state"], jobs: BossJob[] = []) {
      return { address, query, state, jobs };
    },
    visible(node: HTMLElement) {
      return (
        node.getClientRects().length > 0 &&
        getComputedStyle(node).visibility !== "hidden"
      );
    },
  };
  const verification = /安全验证|滑动验证|请完成验证/;
  const login = /扫码登录|登录后查看|请先登录|登录\s*[/／]\s*注册/;
  const prompts = [
    ...document.querySelectorAll<HTMLElement>(
      '[role="dialog"], dialog, .login-dialog, .login-register-dialog, .verify-wrap, .geetest_panel',
    ),
  ]
    .filter(visible)
    .map((node) => node.innerText)
    .join(" ");
  if (
    /^\/web\/passport\/zp\/security\.html$/.test(location.pathname) ||
    verification.test(prompts)
  )
    return result("verification");
  if (
    /^\/web\/user\/?$/.test(location.pathname) ||
    /\/(?:web\/user\/|passport\/)?(?:login|register)(?:\/|$)/.test(
      location.pathname,
    ) ||
    login.test(prompts)
  )
    return result("login");
  if (
    document.readyState === "loading" ||
    [
      ...document.querySelectorAll<HTMLElement>(
        '[aria-busy="true"], .job-list-loading',
      ),
    ].some(visible)
  )
    return result("loading");

  const jobs: BossJob[] = [];
  const seen = new Set<string>();
  const cards = document.querySelectorAll<HTMLElement>(
    ".job-card-wrapper, .job-card-box, .job-card-wrap",
  );
  // Appended results can exceed one snapshot. Keep the cursor on a real card,
  // and fall back to the first card when a numbered page replaced the list.
  const entries: { card: HTMLElement; link: HTMLAnchorElement; href: string }[] = [];
  for (const node of cards) {
    const link = node.querySelector<HTMLAnchorElement>(
      'a[href*="/job_detail/"]',
    );
    if (!link || !visible(link)) continue;
    const card = link.closest("li") ?? node;
    const url = new URL(link.href);
    if (
      url.protocol !== "https:" ||
      !(
        url.hostname === "zhipin.com" || url.hostname.endsWith(".zhipin.com")
      ) ||
      !/^\/job_detail\/[^/]+\.html$/.test(url.pathname)
    )
      continue;
    const href = url.origin + url.pathname;
    if (seen.has(href)) continue;
    seen.add(href);
    entries.push({ card, link, href });
  }
  let cursor = options?.afterUrl ? entries.findIndex(({ href }) => href === options.afterUrl) : -1;
  if (options?.previousUrls && !options.previousUrls.every(
    (url, i, urls) => entries[cursor + 1 - urls.length + i]?.href === url,
  )) cursor = -1;
  const afterUrl = cursor < 0 ? undefined : options?.afterUrl;
  for (const { card, link, href } of entries.slice(cursor + 1)) {
    const name =
      card.querySelector(
        ".job-name, .job-title, [class*=job-name], [class*=job-title]",
      ) ?? link;
    const title = (name.getAttribute("title") || name.textContent || "")
      .trim()
      .replace(/[\uE000-\uF8FF].*$/s, "")
      .replace(/\s*\d+(?:\.\d+)?[-–]\d+(?:\.\d+)?[Kk万千].*$/s, "")
      .trim();
    if (!title) continue;
    const salary =
      card
        .querySelector('.salary, .job-salary, [class*="salary"]')
        ?.textContent?.trim() ?? "";
    jobs.push({
      title,
      company:
        card
          .querySelector('.company-name, a[href*="/gongsi/"]')
          ?.textContent?.trim() ?? "",
      salary: /[\uE000-\uF8FF]/.test(salary) ? "" : salary,
      url: href,
      description: (
        card.querySelector(".job-desc, .job-info, .job-labels, .tag-list")
          ?.textContent ?? card.innerText
      )
        .trim()
        .slice(0, 1200),
    });
    if (jobs.length === 31) break;
  }
  if (jobs.length || afterUrl) {
    const read = { ...result("ready", jobs.slice(0, 30)), afterUrl };
    const expected = options?.advance;
    if (!expected && (!afterUrl || jobs.length)) return read;
    const page = new URL(address);
    if (expected && (page.origin !== "https://www.zhipin.com" || page.pathname !== "/web/geek/jobs" ||
        address !== expected.address || afterUrl !== options?.afterUrl || !expected.jobs.length ||
        !expected.jobs.every((job, i) => job.url === jobs[i]?.url && job.title === jobs[i].title &&
          job.company === jobs[i].company && job.salary === jobs[i].salary && job.description === jobs[i].description)))
      return { ...read, advance: "stale" };
    if (expected && jobs.length > expected.jobs.length) return { ...read, advance: "started" };

    const controls = [...document.querySelectorAll<HTMLElement>(
      '.options-pages .next, .options-pages a:has(.ui-icon-arrow-right), .pagination .next, .pagination .btn-next, .page-wrap .next, .job-list-container .load-more, .job-list-box .load-more',
    )].filter(visible);
    const endMarkers = [...document.querySelectorAll<HTMLElement>(
      '.job-list-container .no-more, .job-list-box .no-more, .job-list-container .list-end, .infinite-status-prompt, .job-list-container .load-more, .job-list-box .load-more',
    )].filter(visible);
    if (endMarkers.some((node) => /^(?:没有更多(?:职位|岗位|数据)?(?:了)?|已加载全部(?:职位|岗位)?|到底了)[~～。.！!]*$/.test(node.innerText.trim())) ||
        (controls.length === 1 && controls[0].matches('.disabled, .is-disabled, [disabled], [aria-disabled="true"]')))
      return expected ? { ...read, advance: "end" } : { ...read, atEnd: true };
    if (!expected) return read;
    if (controls.length === 1) {
      const control = controls[0];
      const label = control.innerText.trim();
      if (control.closest(".job-card-wrapper, .job-card-box, .job-card-wrap, form") ||
          (control.getAttribute("target") && control.getAttribute("target") !== "_self"))
        return { ...read, advance: "unsupported" };
      if (control.matches(".load-more") ? !/^(?:点击)?(?:加载更多|查看更多)(?:职位|岗位)?$/.test(label)
        : label && !/^(?:下[一壹]?页|next|[>›»→❯]+)$/i.test(label))
        return { ...read, advance: "unsupported" };
      const href = control.getAttribute("href");
      if (href && href !== "#" && !/^javascript:(?:;|void\(0\);?)$/i.test(href)) {
        const target = new URL(href, address);
        const withoutPage = (url: URL) => {
          for (const field of ["page", "pageNum", "pageNo"]) url.searchParams.delete(field);
          url.searchParams.sort();
          return url.href;
        };
        if (withoutPage(target) !== withoutPage(page)) return { ...read, advance: "unsupported" };
      }
      control.click();
      return { ...read, advance: "started" };
    }
    // Some layouts append cards when the last card of the scrollable list
    // enters the viewport. Scroll once, never click a job or navigation menu.
    const tail = entries.at(-1)?.card;
    if (!controls.length && tail?.closest(".job-list-box, .job-list-container")) {
      tail.scrollIntoView({ block: "end", behavior: "instant" });
      return { ...read, advance: "started" };
    }
    return { ...read, advance: "unsupported" };
  }

  const body = document.body?.innerText ?? "";
  if (verification.test(body)) return result("verification");
  if (login.test(body)) return result("login");
  const busy = [
    ...document.querySelectorAll<HTMLElement>(
      '[aria-busy="true"], .job-list-loading, .loading',
    ),
  ].some(visible);
  if (busy || /正在加载|加载中/.test(body)) return result("loading");
  if (
    location.pathname === "/web/geek/jobs" &&
    /暂无(?:相关|符合条件的?)?职位|没有找到(?:相关)?职位|未找到(?:相关)?职位|暂无搜索结果/.test(
      body,
    )
  )
    return result("empty");
  return result("unsupported");
}
