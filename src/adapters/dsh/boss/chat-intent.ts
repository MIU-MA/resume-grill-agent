import { z } from "zod";
import type { BossRunIntent } from "../../../core/boss/autopilot.js";
import { bossDirectionList, cityNamePrefix, searchKeywords } from "../../../domain/job-search.js";
import { parseSalary } from "../../../domain/salary.js";
import { bossMatchStrategy, bossStrategies, type BossMatchStrategy } from "../../../domain/boss/strategy.js";
type ChatIntent =
  | { action: "start"; goalId?: string; request?: BossRunIntent; strategy?: BossMatchStrategy }
  | { action: "status" }
  | { action: "stop" }
  | { action: "clarify"; message: string };

const savedGoalLine = /^帮我去\s*BOSS\s*投简历(?:\s+目标\s+(\S+))?$/iu;
const stopLine = /^停止\s*BOSS\s*投递$/iu;
const statusLine = /^查看\s*BOSS\s*投递进度$/iu;
// One explicit application verb, with a named channel or an instruction to use the user's resume.
const applicationLine = /^(?:请\s*)?(?:(?:帮我|替我)\s*)?(?<resume>用(?:我现有的?|我当前的?|现有的?|当前的?|已选的?|我的|这份)?\s*(?:PDF\s*)?主?简历)?\s*(?:(?:帮我|替我)\s*)?(?:(?:去|在|到)?\s*(?<boss>BOSS(?:\s*直聘)?)\s*上?)?\s*(?:(?:帮我|替我)\s*)?(?:直接|自动|开始)?投(?:递)?\s*(?<target>.*)$/iu;
const notAnOrder = /[\r\n?!？“”"'‘’《》`<>]|(?:别|不|勿|禁止).{0,10}(?:投|发送|联系|启动|开始|执行)|暂缓|暂停|停止|取消|只(?:看|查|准备)|模拟|演示|假(?:设|如|装)|如果|能否|能不能|是否|可否|怎么|如何|吗[。！!]?$/u;
const titleEnding = /(?:开发|研发|设计|工程师|分析师|研究员|运营|经理|助理|专员|顾问|架构师|技术员|编辑|策划|管理|实习生?|总监|设计师|工程|专利代理师|员|师|engineer|developer|analyst|designer|manager|specialist|consultant|intern)$/iu;
const clauseInTitle = /[不只仅别]|投|简历|要求|必须|优先|排除|薪|范围|地点|考虑|再|等我|然后|之后|确认|先看|替我|帮我|多少|哪些|全部|开始|准备|模拟|一下|接着|顺便|并且|或者|以外|以下|以上|的|工作地|限定|找|查询|筛选|加班|双休|工资|至少|最多|男女|暂时|明天|稍后|届时/u;
const vagueRole = /[你我他她它这那哪啥几每某]|[一二三四五六七八九十百两\d]+\s*(?:个|种|类|份)|合适|适合|匹配的|相关|其它|其他|类似|随便|随意|任意|任选|任何|所有|不限|都行|都可|不错|靠谱|感兴趣|^(?:推荐|匹配|热门|远程|全职|兼职)$|一点|一些|一批|想要|看看|试试|示例|举例|例如|样例|附近|朝九晚五|包吃|月入|\d+\s*(?:k|万|元|天|小时)|\b(?:any|all|some|these|those|suitable)\b/iu;
const roleQualifier = /全职|兼职|远程|外包|到岗|通勤|五险|社保|福利|包住|周末|立即|立刻|转发|发邮件|暂停|消息|撤回|上限|以内|带薪|弹性工时/u;
const genericRole = /^(?:工作|机会|招聘|职务|职业|用工|有空缺|优质|热门|理想|好点|不错|不限|相似|一点|[零〇一二三四五六七八九十百千万两]+)$/u;
const locationName = /^[\p{Script=Han}]{2,10}$/u;
const shortLabel = /^[\p{L}\p{N}][\p{L}\p{N} .+#-]{0,39}$/u;

function asRole(text: string) {
  const label = text.trim();
  const suffix = label.match(/(?:的?岗位|的?职位|岗)$/u)?.[0];
  const role = suffix ? label.slice(0, -suffix.length).trim() : label;
  if (!shortLabel.test(role) || !/\p{L}/u.test(role) || role.length < 2 ||
      clauseInTitle.test(role) || vagueRole.test(role) || roleQualifier.test(role) || genericRole.test(role)) return;
  // “风控岗位” names a role. In “……的岗位” an unknown descriptor can instead be a condition.
  if ((suffix && !suffix.startsWith("的")) || searchKeywords([role]).length > 1 || titleEnding.test(role)) return role;
}

function roleAndLocation(value: string) {
  const text = value.trim();
  // A bare prefix such as “上海前端” must have a recognisable place/role boundary.
  // The explicit “某某市的…” form also works for cities outside the common prefixes.
  const place = text.match(/^([\p{Script=Han}]{2,8}市)的/u)?.[1] ?? text.match(cityNamePrefix)?.[0];
  if (place && clauseInTitle.test(place)) return;
  const role = asRole(place ? text.slice(place.length).replace(/^(?:市的|的)\s*/u, "") : text);
  if (role) return { directions: [role], ...(place && {cities: [place.replace(/市$/u, "")]}) };
}

function applyClause(request: BossRunIntent, clause: string) {
  const city = clause.match(/^(?:只投|仅限|限于|工作(?:地点|城市)\s*[:：]?|城市\s*[:：])\s*([\p{Script=Han}]{2,10})$/u)?.[1];
  if (city && locationName.test(city) && !clauseInTitle.test(city)) {
    if (!/^(?:工作地点|工作城市|城市)/u.test(clause) && !city.endsWith("市") && city.match(cityNamePrefix)?.[0] !== city)
      return false;
    const name = city.replace(/市$/u, "");
    if (request.cities && !request.cities.includes(name)) return false;
    request.cities = [name];
    return true;
  }
  const excluded = clause.match(/^(?:排除|跳过)\s*(.+)$/u)?.[1]?.trim();
  if (excluded && shortLabel.test(excluded) && !clauseInTitle.test(excluded)) {
    (request.exclude ??= []).push(excluded);
    return true;
  }
  if (/^(?:月薪|日薪)/u.test(clause)) {
    const salary = parseSalary(clause.replace(/^(月薪|日薪)\s*(?:至少|不低于)\s*(.+)$/u, "$1$2以上"));
    if (!salary || request.salary) return false;
    request.salary = salary;
    return true;
  }
  const preference = clause.match(/^(.+?)优先$/u)?.[1] ?? clause.match(/^(.+?)也考虑$/u)?.[1];
  if (preference && shortLabel.test(preference) && !clauseInTitle.test(preference)) {
    request.preferences = [request.preferences, clause].filter(Boolean).join("，");
    return true;
  }
  return false;
}

const clarify: ChatIntent = {
  action: "clarify",
  message: "请明确这轮要投的岗位和条件，例如“用现有简历帮我投上海的前端岗位”或“去 BOSS 投前端开发，上海优先”。复杂条件可在 BOSS 工作台填写。",
};

/** Parse only the entire user directive. No model inference, no workspace access or side effects. */
export function bossChatIntent(text: string): ChatIntent | undefined {
  const line = text.trim().replace(/[。！!]$/u, "");
  if (stopLine.test(line)) return { action: "stop" };
  if (statusLine.test(line)) return { action: "status" };
  if (!line || line.length > 500 || notAnOrder.test(line)) return;
  const suffix = line.match(/[,，]\s*(精准投递|均衡投递|广泛投递)$/u);
  const strategy = bossMatchStrategy.options.find(value => bossStrategies[value].label === suffix?.[1]);
  const selection = strategy ? { strategy } : {};
  const order = suffix ? line.slice(0, suffix.index).trim() : line;
  const saved = savedGoalLine.exec(order);
  if (saved) {
    if (!saved[1] || z.uuid().safeParse(saved[1]).success) return { action: "start", goalId: saved[1], ...selection };
    return;
  }
  const parts = applicationLine.exec(order)?.groups;
  if (!parts || (!parts.resume && !parts.boss)) return;
  if (parts.target.trim() === "简历") return { action: "start", goalId: undefined, ...selection };
  const [direction, ...clauses] = parts.target.split(/[,，]/u);
  const roles = direction.split("、").map(roleAndLocation);
  const request: BossRunIntent | undefined = roles[0];
  if (!request || roles.length > 8) return clarify;
  for (const extra of roles.slice(1)) {
    // Avoid applying one role's location to the rest of a multi-role request.
    if (!extra || extra.cities || request.cities) return clarify;
    request.directions = bossDirectionList(...request.directions,...extra.directions);
  }
  if (!clauses.every(clause => applyClause(request, clause.trim()))) return clarify;
  return { action: "start", request, ...selection };
}
