export const cityNamePrefix = /^(?:北京|上海|广州|深圳|杭州|南京|苏州|无锡|宁波|东莞|佛山|珠海|厦门|福州|泉州|天津|重庆|成都|武汉|西安|长沙|青岛|济南|郑州|合肥|南昌|南宁|昆明|贵阳|太原|沈阳|大连|长春|哈尔滨|石家庄|兰州|西宁|银川|乌鲁木齐|呼和浩特|海口|拉萨|香港|澳门|北海)/u;

const normalize = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s_‐‑–—-]/g, "");

const fullStackNames = ["全栈", "全端", "Full Stack"];
const frontendNames = ["前端", "Frontend", "Front-end"];
const backendNames = ["后端", "服务端", "Backend", "Back-end"];
const aiAppNames = [
  "AI应用",
  "AI应用开发",
  "AI应用工程师",
  "大模型应用",
  "LLM应用",
  "AI Engineer",
  "LLM Engineer",
  "Applied AI",
];

// Core alias groups used both for outbound search queries and title matching.
const aliases = [
  fullStackNames,
  frontendNames,
  backendNames,
  ["产品经理", "Product Manager"],
  ["产品运营", "Product Operations"],
  ["运营", "Operations"],
  ["财务", "Finance"],
  ["会计", "Accountant", "Accounting"],
  ["人力资源", "人事", "HR", "Human Resources"],
  ["招聘", "Recruiter", "Recruitment"],
  ["测试", "测试开发", "QA", "Quality Assurance"],
  ["运维", "DevOps", "SRE"],
  ["数据分析", "Data Analyst"],
  ["数据科学", "Data Scientist"],
  ["算法", "Algorithm"],
  ["机器学习", "Machine Learning"],
  aiAppNames,
  ["交互设计", "Interaction Designer", "UX Designer"],
  ["视觉设计", "Visual Designer", "UI Designer"],
  ["平面设计", "Graphic Designer"],
  ["设计", "Designer"],
  ["市场", "Marketing"],
  ["销售", "Sales"],
  ["客服", "Customer Service"],
  ["法务", "Legal Counsel"],
  ["律师", "Lawyer"],
  ["护士", "Nurse"],
  ["教师", "Teacher"],
  ["机械", "Mechanical"],
  ["电气", "Electrical"],
  ["嵌入式", "Embedded"],
  ["采购", "Purchasing", "Procurement"],
  ["供应链", "Supply Chain"],
  ["视频剪辑", "Video Editor"],
  ["游戏策划", "Game Designer"],
];

// Additional title-matching-only aliases (do not bloat outbound search query budgets).
const titleOnlyAliases: ReadonlyArray<readonly string[]> = [
  [...backendNames, "后台"],
  [...frontendNames, "Web前端", "H5开发"],
  [
    ...aiAppNames,
    "AI Agent",
    "Agent开发",
    "Agent工程师",
    "智能体",
    "智能体开发",
    "大模型开发",
    "大模型工程师",
    "LLM开发",
    "LLM工程师",
    "AIGC",
    "RAG",
  ],
  ["Go", "Golang"],
  ["Node.js", "NodeJS"],
  ["C++", "CPP"],
  ["Android", "安卓"],
  ["iOS", "苹果开发"],
  ["客户端", "移动端", "Mobile"],
  ["数据开发", "数据工程", "大数据", "Data Engineer"],
  ["测试", "测试开发", "测开", "QA", "Quality Assurance"],
  ["信息安全", "网络安全", "安全工程师", "Security"],
];

const QUERY_PREFIX = /^(?:高级|资深|初级|中级|senior|junior)/i;
const QUERY_SUFFIX =
  /(?:开发工程师|研发工程师|工程师|开发岗|岗位|开发|engineer|developer|specialist)$/i;

const TITLE_PREFIX =
  /^(?:高级|资深|初级|中级|专家级?|首席|主管|核心|senior|junior|staff|principal|lead)/i;
const TITLE_SUFFIX =
  /(?:开发工程师|研发工程师|应用工程师|系统工程师|软件工程师|工程师|架构师|技术专家|专家|开发岗|研发岗|岗位|实习生|日常实习|暑期实习|寒假实习|实习|校园招聘|校招|社会招聘|社招|研发|开发|engineer|developer|architect|specialist|intern(?:ship)?)$/i;

const TECH_TOKEN_PATTERN =
  /^(?:go|golang|java|python|rust|c\+\+|cpp|c#|php|ruby|scala|kotlin|swift|typescript|javascript|react|vue(?:\.js)?|angular|svelte|next\.js|node\.js|nodejs|flutter|harmonyos|鸿蒙|android|安卓|ios|k8s|kubernetes|docker|flink|spark|kafka|hadoop|mysql|postgresql|redis|clickhouse|elasticsearch|cuda|triton|vllm|rag|aigc|agent)$/i;

const BACKEND_LANG_DEV_TITLE =
  /(?:(?:^|[^a-z0-9])(?:go|golang|java|php|rust|node\.?js|python|c\+\+)(?:$|[^a-z0-9]))/i;
const FRONTEND_TECH_DEV_TITLE =
  /(?:(?:^|[^a-z0-9])(?:react|vue(?:\.js)?|angular|next\.js|nuxt|typescript|javascript|h5|小程序|uniapp)(?:$|[^a-z0-9]))/i;
const DEV_ROLE_MARKER =
  /开发|研发|工程师|架构师|技术专家|后端|后台|服务端|前端|全栈|全端|engineer|developer|architect/i;
const NON_BACKEND_ROLE_MARKER =
  /前端|frontend|front-end|算法|algorithm|测试|测开|qa|运维|devops|sre|嵌入式|embedded|客户端|移动端|android|安卓|ios|数据分析|数据科学|量化|硬件|芯片|驱动|销售|财务|行政|客服|人力|人事|设计|运营|产品经理|讲师|教师/i;
const NON_FRONTEND_ROLE_MARKER =
  /后端|后台|服务端|backend|back-end|算法|测试|运维|嵌入式|硬件|芯片|集成电路|rtl|asic|\bsoc\b|销售|财务|行政|客服|人力|人事|运营|产品经理/i;
const NON_DEV_SUFFIX =
  /财务|会计|审计|销售|客服|行政|文员|人力|人事|招聘|法务|律师|设计|运营|市场|采购|供应链|教师|护士|主播/;

function aliasGroup(term: string) {
  const name = normalize(term)
    .replace(QUERY_PREFIX, "")
    .replace(QUERY_SUFFIX, "");
  return aliases.find((group) =>
    group.some((alias) => normalize(alias) === name),
  );
}

function stripTitleDecorators(term: string) {
  let name = normalize(term).replace(TITLE_PREFIX, "");
  for (let i = 0; i < 3; i++) {
    const next = name.replace(TITLE_SUFFIX, "");
    if (!next || next === name) break;
    name = next;
  }
  return name;
}

function titleAliasGroup(term: string) {
  const exact = normalize(term);
  const stripped = stripTitleDecorators(term);
  return (
    titleOnlyAliases.find((group) =>
      group.some((alias) => {
        const a = normalize(alias);
        return a === exact || a === stripped;
      }),
    ) ??
    aliases.find((group) =>
      group.some((alias) => {
        const a = normalize(alias);
        return a === exact || a === stripped;
      }),
    )
  );
}

function splitCompositeDirection(term: string): string[] {
  const cleaned = term
    .normalize("NFKC")
    .trim()
    .replace(/[（）()【】[\]]/g, " ");
  // Do not split terms that already resolve cleanly as a single known occupation (e.g. "AI 应用开发").
  if (titleAliasGroup(cleaned)) return [];
  const rawParts = cleaned
    .split(/[\s/／·、,，|+]+/)
    .flatMap((part) => {
      if (!part) return [];
      const glued = part.match(
        /^([A-Za-z][A-Za-z0-9.+#-]*?)([\p{Script=Han}]{2,})$/u,
      );
      if (glued && TECH_TOKEN_PATTERN.test(glued[1])) {
        return [glued[1], glued[2]];
      }
      const reverseGlued = part.match(
        /^([\p{Script=Han}]{2,}?)([A-Za-z][A-Za-z0-9.+#-]*)$/u,
      );
      if (reverseGlued && TECH_TOKEN_PATTERN.test(reverseGlued[2])) {
        return [reverseGlued[1], reverseGlued[2]];
      }
      return [part];
    })
    .map((part) => part.trim())
    .filter(Boolean);

  const tokens: string[] = [];
  for (const part of rawParts) {
    if (
      /^(?:高级|资深|初级|中级|工程师|开发|研发|架构师|专家|实习生?|校招|社招|岗位)$/.test(
        part,
      )
    )
      continue;
    if (!stripTitleDecorators(part)) continue;
    tokens.push(part);
  }
  return [...new Map(tokens.map((t) => [normalize(t), t])).values()];
}

function singleTermMatches(text: string, term: string): boolean {
  const value = normalize(text);
  const target = normalize(term);
  if (!target) return false;
  if (
    /前端|frontend/.test(target) &&
    /芯片|集成电路|RTL|ASIC|\bSoC\b/i.test(text)
  )
    return false;
  if (!value.includes(target)) return false;
  // Short Latin names such as HR, QA and Go must be words, not substrings.
  if (/^[a-z]{1,3}$/i.test(term))
    return new RegExp(`(?:^|[^a-z0-9])${term}(?:$|[^a-z0-9])`, "i").test(text);
  return true;
}

function tokenOrAliasMatches(text: string, token: string): boolean {
  if (singleTermMatches(text, token)) return true;
  const group = titleAliasGroup(token);
  if (group?.some((alias) => singleTermMatches(text, alias))) return true;
  const stripped = stripTitleDecorators(token);
  if (stripped && TECH_TOKEN_PATTERN.test(stripped)) {
    return singleTermMatches(text, stripped);
  }
  return false;
}

function isBackendGroup(group?: readonly string[]) {
  return Boolean(group && group.includes("后端"));
}

function isFrontendGroup(group?: readonly string[]) {
  return Boolean(group && group.includes("前端"));
}

function broadOccupationTitleMatch(title: string, group?: readonly string[]) {
  if (!group || !DEV_ROLE_MARKER.test(title)) return false;
  if (isBackendGroup(group)) {
    return (
      BACKEND_LANG_DEV_TITLE.test(title) &&
      !NON_BACKEND_ROLE_MARKER.test(title)
    );
  }
  if (isFrontendGroup(group)) {
    return (
      FRONTEND_TECH_DEV_TITLE.test(title) &&
      !NON_FRONTEND_ROLE_MARKER.test(title)
    );
  }
  return false;
}

/** Literal terms remain valid for any occupation; aliases never replace the requested direction. */
export function searchKeywords(keywords: string[]) {
  const terms = keywords.map((term) => term.trim()).filter(Boolean);
  for (const term of [...terms]) terms.push(...(aliasGroup(term) ?? []));
  return [...new Map(terms.map((term) => [normalize(term), term])).values()];
}

/** Additional search terms are suggestions only. The user selects them before starting a run. */
export function bossDirectionOptions(term: string) {
  const group = titleAliasGroup(term);
  const suffix = term.match(/暑期实习|日常实习|寒假实习|实习|校招|社招/)?.[0] ??
    (/\bintern(?:ship)?\b/i.test(term) ? "实习" : "");
  let same: string[] = [], related: string[] = [];
  if (group && isFrontendGroup(group)) {
    same = ["前端","Web前端","H5开发"];
    related = ["小程序开发","全栈开发","AI应用开发"];
  } else if (group && isBackendGroup(group)) {
    same = ["后端开发","服务端开发"];
    related = ["全栈开发","AI应用开发"];
  } else if (group?.includes("AI应用") || /智能体|Agent开发|大模型应用/i.test(term)) {
    same = ["AI应用开发","大模型应用开发","智能体开发"];
    related = ["全栈开发","前端开发","后端开发"];
  } else if (group?.includes("全栈")) {
    same = ["全栈开发","全端开发"];
    related = ["前端开发","后端开发","AI应用开发"];
  } else if (group) {
    same = group.filter(alias=>/[\p{Script=Han}]/u.test(alias)).slice(0,3);
  }
  const expand = (names:string[]) => names.map(name=>name+suffix).filter(name=>normalize(name)!==normalize(term));
  return {same:expand(same),related:expand(related)};
}

export function sameBossDirection(a: string, b: string) {
  return normalize(a) === normalize(b);
}

export function bossDirectionList(...terms:string[]) {
  const names = terms.map(t=>t.trim()).filter(Boolean);
  return names.filter((term,i)=>names.findIndex(t=>sameBossDirection(t,term))===i);
}

/** Keep different requested occupations ahead of extra aliases for one occupation. */
export function searchQueries(keywords: string[], limit = 6) {
  const groups = keywords.map((term) => searchKeywords([term]));
  const result = new Map<string, string>();
  for (
    let index = 0;
    index < Math.max(0, ...groups.map((group) => group.length));
    index++
  ) {
    for (const group of groups) {
      const term = group[index];
      if (term && !result.has(normalize(term)))
        result.set(normalize(term), term);
      if (result.size >= limit) return [...result.values()];
    }
  }
  return [...result.values()];
}

export function matchesJobTitle(title: string, keywords: string[]) {
  if (searchKeywords(keywords).some((term) => singleTermMatches(title, term)))
    return true;
  for (const raw of keywords) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const group = titleAliasGroup(trimmed);
    if (group?.some((alias) => singleTermMatches(title, alias))) return true;
    if (broadOccupationTitleMatch(title, group)) return true;
    const parts = splitCompositeDirection(trimmed);
    if (parts.length >= 2) {
      if (parts.every((part) => tokenOrAliasMatches(title, part))) return true;
      const techParts = parts.filter((part) =>
        TECH_TOKEN_PATTERN.test(stripTitleDecorators(part) || part),
      );
      const roleParts = parts.filter((part) => !techParts.includes(part));
      if (
        techParts.length &&
        techParts.every((part) => tokenOrAliasMatches(title, part)) &&
        DEV_ROLE_MARKER.test(title)
      ) {
        const asksBackend = roleParts.some((p) => isBackendGroup(titleAliasGroup(p)));
        const asksFrontend = roleParts.some((p) => isFrontendGroup(titleAliasGroup(p)));
        if (asksBackend && NON_BACKEND_ROLE_MARKER.test(title)) continue;
        if (asksFrontend && NON_FRONTEND_ROLE_MARKER.test(title)) continue;
        return true;
      }
    } else if (parts.length === 1) {
      const only = parts[0];
      if (tokenOrAliasMatches(title, only)) return true;
      if (broadOccupationTitleMatch(title, titleAliasGroup(only))) return true;
    }
  }
  return false;
}

/** Only vague job titles may borrow direction from their own job description. */
export function isGenericJobTitle(title: string) {
  const trimmed = title.trim();
  const base = trimmed
    .replace(/[（(【[][^）)\]】]{0,40}[）)\]】]\s*$/g, "")
    .replace(/\s*[-–—·/／]\s*[^-–—·/／]{1,30}$/, (suffix) =>
      NON_DEV_SUFFIX.test(suffix) ? suffix : "",
    )
    .trim();
  if (NON_DEV_SUFFIX.test(trimmed)) return false;
  return /^(?:(?:高级|资深|初级|中级|实习|校招|社招|软件|技术|研发|开发|平台|系统|基础架构|核心|应用|业务|通用|senior|junior|staff|principal|software|graduate|intern)\s*)*(?:工程师|开发人员|研发人员|研发|开发|技术专家|专家|架构师|engineer|developer)[\s（(]*$/i.test(
    base,
  );
}

export function matchesJob(
  title: string,
  description: string,
  keywords: string[],
) {
  if (matchesJobTitle(title, keywords)) return true;
  if (isGenericJobTitle(title) && matchesJobTitle(description, keywords))
    return true;
  if (description.trim()) {
    for (const raw of keywords) {
      const parts = splitCompositeDirection(raw);
      if (parts.length < 2) continue;
      const inTitle = parts.filter((part) => tokenOrAliasMatches(title, part));
      if (!inTitle.length) continue;
      const missing = parts.filter((part) => !inTitle.includes(part));
      if (missing.every((part) => tokenOrAliasMatches(description, part))) {
        const asksBackend = parts.some((p) => isBackendGroup(titleAliasGroup(p)));
        const asksFrontend = parts.some((p) => isFrontendGroup(titleAliasGroup(p)));
        if (asksBackend && NON_BACKEND_ROLE_MARKER.test(title)) continue;
        if (asksFrontend && NON_FRONTEND_ROLE_MARKER.test(title)) continue;
        return true;
      }
    }
  }
  return false;
}
