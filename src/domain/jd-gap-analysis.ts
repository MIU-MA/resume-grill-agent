import type { AnalysisMeta } from "./llm-analysis.js";
export type TrackId =
  | "ai-app"
  | "ai-perf"
  | "distributed-storage"
  | "platform-backend"
  | "frontend-client"
  | "general";

export type FitLevel = "strong_fit" | "partial_fit" | "mismatch_warning";

export type CapabilityEvidence = {
  key: string;
  label: string;
  track: TrackId;
  jdQuote: string;
  resumeQuote?: string;
};

export type JdGapAnalysis = {
  analysisMeta?: AnalysisMeta;
  semanticNotes?: string[];
  primaryTrack: TrackId;
  primaryTrackLabel: string;
  secondaryTracks: Array<{ id: TrackId; label: string }>;
  fitLevel: FitLevel;
  fitSummary: string;
  matchedCapabilities: CapabilityEvidence[];
  missingCapabilities: CapabilityEvidence[];
  riskIsolations: string[];
  recommendedPositioning: string[];
};

type CapabilityRule = {
  key: string;
  label: string;
  track: Exclude<TrackId, "general">;
  pattern: RegExp;
  /** Optional stricter check on resume text to prevent weak API mentions from passing as deep engine work. */
  resumeGuard?: RegExp;
  /** These terms also occur in UI work and only qualify in a backend context. */
  backendTerms?: RegExp;
};

const TRACK_LABELS: Record<TrackId, string> = {
  "ai-app": "AI 应用架构 / Agent / Workflow",
  "ai-perf": "AI 推理 / 算子 / 通信性能优化",
  "distributed-storage": "大规模分布式系统 / 存储架构",
  "platform-backend": "后端架构 / 平台工程 / 核心链路治理",
  "frontend-client": "前端工程 / 桌面工作台交互",
  general: "通用工程 / 综合岗位",
};

const CAPABILITY_RULES: readonly CapabilityRule[] = [
  // Track 1: AI 应用架构 / Agent / RAG / Workflow
  {
    key: "agent-tool-use",
    label: "Agent 与 Tool Use / Function Calling 编排",
    track: "ai-app",
    pattern: /\b(?:agent|mcp|tool\s*use|function\s*calling)\b|智能体|多智能体|工具调用/i,
  },
  {
    key: "llm-workflow",
    label: "大模型业务流程与 Workflow 编排",
    track: "ai-app",
    pattern: /\b(?:workflow|dsl|langchain|langgraph|dify|coze)\b|工作流编排|自动化流程|低代码|无代码/i,
  },
  {
    key: "rag-retrieval",
    label: "RAG 检索增强（向量库 / Embedding / Rerank）",
    track: "ai-app",
    pattern: /\b(?:rag|embedding|rerank|milvus|qdrant|faiss|pinecone|chroma|pgvector)\b|向量检索|向量数据库|检索增强|混合检索|知识库召回/i,
  },
  {
    key: "prompt-engineering",
    label: "提示词设计",
    track: "ai-app",
    pattern: /\bprompt(?:\s+engineering)?\b|提示词/i,
  },
  {
    key: "prompt-guardrail-eval",
    label: "大模型护栏与效果评测",
    track: "ai-app",
    pattern: /\b(?:guardrail|eval|evaluation|grounding)\b|防幻觉|事实校验|离线评测|效果评估/i,
  },
  {
    key: "llm-app-integration",
    label: "大模型应用集成",
    track: "ai-app",
    pattern: /\b(?:llm|openai|claude|gemini|deepseek)\b|大模型(?:应用|\s*API)|大语言模型|业务系统智能化/i,
  },
  {
    key: "ai-development-tools",
    label: "AI 辅助开发工具",
    track: "ai-app",
    pattern: /\bcopilot\b|AI\s*(?:Code Review|编程工具|辅助开发)|(?:研发|开发)中使用\s*AI\s*工具/i,
  },

  // Track 2: AI 推理 / 模型 / 通信 / 计算性能优化
  {
    key: "model-quant-sparsity",
    label: "模型量化（INT4/INT8/FP8）与稀疏化",
    track: "ai-perf",
    pattern: /\b(?:int4|int8|fp8|gptq|awq|smoothquant|sparse\s*attention)\b|模型量化|混合精度量化|稀疏化/i,
  },
  {
    key: "inference-engine-opt",
    label: "推理引擎优化（KV Cache / Continuous Batching / Speculative Decoding / MoE）",
    track: "ai-perf",
    pattern: /\b(?:vllm|sglang|tensorrt(?:-llm)?|kv\s*cache|prefix\s*cache|continuous\s*batching|speculative\s*decoding|moe)\b|推理优化|投机解码|专家路由/i,
    resumeGuard: /\b(?:kv\s*cache|prefix\s*cache|continuous\s*batching|speculative\s*decoding|moe|ttft|tpot|profiler|nsight)\b|推理优化|推理加速|投机解码|专家路由|显存优化|算子融合|量化/i,
  },
  {
    key: "gpu-kernel-compute",
    label: "GPU / AI 芯片算子与编译优化（CUDA / Triton / MLIR / TVM）",
    track: "ai-perf",
    pattern: /\b(?:cuda|rocm|triton|mlir|tvm|gemm|cutlass|nsight)\b|算子融合|核心算子|昇腾|寒武纪|核函数|gpu\s*profiling/i,
    resumeGuard: /\b(?:cuda|rocm|triton|mlir|tvm|gemm|cutlass|nsight)\b|算子融合|核心算子|核函数|gpu\s*profiling/i,
  },
  {
    key: "distributed-comm-opt",
    label: "分布式训练与推理通信优化（RDMA / NCCL / HCCL / AllReduce）",
    track: "ai-perf",
    pattern: /\b(?:rdma|nccl|hccl|gloo|allreduce|allgather|reducescatter|roce|infiniband)\b|通信拓扑|国产高速网卡|通信优化/i,
    resumeGuard: /\b(?:rdma|nccl|hccl|gloo|allreduce|allgather|reducescatter|roce|infiniband)\b|通信拓扑|集合通信|通信优化/i,
  },

  // Track 3: 分布式系统 / 存储架构
  {
    key: "distributed-storage-engine",
    label: "分布式存储 / 对象存储 / 分片与多副本",
    track: "distributed-storage",
    pattern: /\b(?:ceph|hdfs|s3|minio|rocksdb|lsm(?:-tree)?|tikv|etcd)\b|分布式存储|对象存储|数据分片|分库分表|多副本/i,
    resumeGuard: /\b(?:ceph|hdfs|rocksdb|lsm(?:-tree)?|tikv|etcd)\b|分布式存储|对象存储(?:架构|引擎|网关|集群)|数据分片|分库分表|多副本|纠删码|存储引擎|冷热分层/i,
  },
  {
    key: "consensus-ha",
    label: "分布式一致性协议与高可用容灾（Raft / Paxos / 多活）",
    track: "distributed-storage",
    pattern: /\b(?:raft|paxos|zab|tcc|saga)\b|一致性协议|异地多活|两地三中心|单元化|分布式事务/i,
  },
  {
    key: "search-engine-scale",
    label: "大规模搜索引擎与海量元数据治理",
    track: "distributed-storage",
    pattern: /\b(?:elasticsearch|opensearch|clickhouse|doris|starrocks)\b|搜索引擎|倒排索引|冷热分层|数据迁移|元数据管理/i,
    resumeGuard: /\b(?:clickhouse|doris|starrocks)\b|搜索引擎(?:架构|内核)|倒排索引|索引分片|集群调优|冷热分层|海量元数据|数据迁移/i,
  },

  // Track 4: 平台架构 / 后端核心链路治理
  {
    key: "backend-consistency",
    label: "事务一致性 / 幂等防重 / 状态机与故障恢复",
    track: "platform-backend",
    pattern: /事务|幂等|防重|乐观锁|写前日志|崩溃恢复|(?:数据|最终|强|弱|读写|副本|分布式|缓存)一致性|at-most-once|singleflight|请求折叠/i,
    backendTerms: /状态机/,
  },
  {
    key: "security-governance",
    label: "安全边界 / 权限隔离 / 审计与稳定性治理",
    track: "platform-backend",
    pattern: /\b(?:ssrf|csrf|rbac|acl|oauth|jwt|tls|audit)\b|权限隔离|审计|风控|安全边界|限流|熔断|降级|可观测/i,
  },
  {
    key: "platform-modularity",
    label: "模块化平台抽象 / 多协议适配 / 工程治理",
    track: "platform-backend",
    pattern: /模块化(?:平台|适配|服务)|多协议适配|六边形架构|领域驱动|\bddd\b|微内核/i,
    backendTerms: /模块化|插件化|平台化|适配器|ci\/cd|自动化测试|可扩展架构/i,
  },
  {
    key: "data-access-perf",
    label: "数据库索引 / 缓存 / 并发与 I/O 性能治理",
    track: "platform-backend",
    pattern: /\b(?:sqlite|mysql|postgres(?:ql)?|redis|kafka|mq|n\+1)\b|索引优化|数据库索引|连接池|批量查询|缓存(?:穿透|击穿|雪崩)|分布式缓存/i,
    backendTerms: /\b(?:lru|cache)\b|缓存|并发控制|异步/i,
  },

  // Track 5: 前端 / 桌面客户端
  {
    key: "frontend-ui-arch",
    label: "前端架构与组件工程",
    track: "frontend-client",
    pattern: /\b(?:webpack|vite)\b|前端(?:架构|工程化)|组件库|组件化开发/i,
  },
  {
    key: "frontend-electron",
    label: "Electron 桌面应用开发",
    track: "frontend-client",
    pattern: /\belectron\b/i,
  },
  {
    key: "frontend-miniprogram",
    label: "小程序开发",
    track: "frontend-client",
    pattern: /小程序|\bmini[ -]?programs?\b/i,
  },
  {
    key: "frontend-device-compatibility",
    label: "多端适配与兼容性",
    track: "frontend-client",
    pattern: /跨设备|多(?:终)?端兼容|移动端适配|响应式布局|跨端适配|responsive (?:design|layout)/i,
  },
  {
    key: "frontend-performance",
    label: "前端加载与渲染性能优化",
    track: "frontend-client",
    pattern: /前端性能|首屏(?:渲染|加载|优化)|(?:页面|用户端)加载速度|资源压缩|\b(?:web vitals|lighthouse)\b/i,
  },
  {
    key: "frontend-web-standards",
    label: "Web 标准与页面结构样式",
    track: "frontend-client",
    pattern: /\b(?:html5?|css3?)\b|Web\s*标准/i,
  },
];

const backendContext = /后端|服务端|微服务|数据库|数据访问|订单|交易|存储引擎|backend|server.side/i;
const frontendContext = /前端|桌面端|客户端|移动端|浏览器|小程序|页面|组件|渲染|用户体验|体验一致性|\b(?:javascript|typescript|react|vue|electron)\b/i;

function evidenceLines(text: string): string[] {
  return text.split(/[\r\n。；;]/).map((line) => line.trim()).filter(Boolean);
}

function findQuote(lines: string[], rule: CapabilityRule, options: { resume?: boolean; backendRole?: boolean } = {}) {
  for (const line of lines) {
    const normalized = line.normalize("NFKC");
    let pattern = options.resume && rule.resumeGuard ? rule.resumeGuard : rule.pattern;
    if (!pattern.test(normalized)) {
      if (!rule.backendTerms || frontendContext.test(normalized) ||
          !(backendContext.test(normalized) || options.backendRole) || !rule.backendTerms.test(normalized)) continue;
      pattern = rule.backendTerms;
    }
    // Keep an actual substring containing the signal even in a long, single-line JD.
    for (let start = 0; start < line.length; start += 100) {
      const quote = line.slice(start, start + 140);
      if (pattern.test(quote.normalize("NFKC"))) return quote;
    }
  }
}

// Alternatives share one requirement. Conjunctive lists retain each named technology.
const technologyGroups = [
  { key: "framework", label: "前端框架", choices: [
    { name: "React", pattern: /\breact(?:\.js)?\b/i },
    { name: "Vue", pattern: /\bvue(?:\.js|[23])?\b/i },
    { name: "Angular", pattern: /\bangular(?:js)?\b/i },
    { name: "Next.js", pattern: /\bnext\.js\b/i },
  ] },
  { key: "language", label: "前端脚本语言", choices: [
    { name: "JavaScript", pattern: /\b(?:javascript|ecmascript|es6)\b/i },
    { name: "TypeScript", pattern: /\btypescript\b/i },
  ] },
];

type Technology = { name: string; pattern: RegExp };

function technologyRequirements(line: string, choices: Technology[]) {
  const technology = "(?:" + choices.map((choice) => choice.pattern.source).join("|") + ")";
  const separator = "\\s*(?:[、,/]|或者?|和|与|以及|及|\\band\\b|\\bor\\b)\\s*";
  const lists = line.matchAll(new RegExp(technology + "(?:" + separator + technology + ")*", "gi"));
  const requirements: Technology[][] = [];
  for (const match of lists) {
    const prefix = line.slice(0, match.index);
    const suffix = line.slice(match.index + match[0].length);
    const explicitChoice = /(?:至少一(?:种|门)|任选(?:一(?:种|门))?|one of)\s*(?:(?:主流|现代|常用|前端|脚本|编程|框架|语言|技术)\s*)*[(:]?\s*$/i.test(prefix) ||
      /^\s*\)?\s*(?:之一|中(?:的)?(?:至少)?一(?:种|门)|任选一(?:种|门))/.test(suffix);
    const parts = explicitChoice ? [match[0]] : match[0].split(/和|与|以及|及|\band\b/i);
    for (const part of parts) {
      const named = choices.filter((choice) => choice.pattern.test(part));
      // ES6 following “JavaScript/TypeScript”, for instance, is a repeated mention
      // of the JavaScript language in this rule, not another language requirement.
      if (named.length === 1 && !part.toLowerCase().includes(named[0].name.toLowerCase()) &&
          requirements.some((group) => group.includes(named[0]))) continue;
      if (explicitChoice || /\/|或|\bor\b/i.test(part)) requirements.push(named);
      else requirements.push(...named.map((choice) => [choice]));
    }
  }
  return requirements;
}

function frontendTechnologies(jdLines: string[], resumeLines: string[]): CapabilityEvidence[] {
  const items = new Map<string, CapabilityEvidence>();
  for (const group of technologyGroups) {
    for (const line of jdLines) {
      const normalized = line.normalize("NFKC");
      for (const required of technologyRequirements(normalized, group.choices)) {
        const key = "frontend-" + group.key + "-" + required.map((c) => c.name.toLowerCase()).join("-");
        if (items.has(key)) continue;
        const jdRule: CapabilityRule = {
          key, label: group.label, track: "frontend-client",
          pattern: new RegExp(required.map((c) => c.pattern.source).join("|"), "i"),
        };
        const jdQuote = findQuote([line], jdRule)!;
        const resumeQuote = findQuote(resumeLines, jdRule, { resume: true });
        const evidenced = resumeQuote
          ? required.filter((choice) => choice.pattern.test(resumeQuote.normalize("NFKC")))
          : required;
        const label = group.label + "（" + evidenced.map((c) => c.name).join(resumeQuote ? "、" : " 或 ") + "）";
        items.set(key, { key, label, track: "frontend-client", jdQuote, ...(resumeQuote ? { resumeQuote } : {}) });
      }
    }
  }
  return [...items.values()];
}

/** Keep named frontend requirements tied to the quoted resume evidence during model enrichment. */
export function supportsFrontendClaim(key: string, label: string, jdQuote: string, resumeQuote: string): boolean {
  const rules = CAPABILITY_RULES.filter((rule) => rule.track === "frontend-client");
  const resumeLines = evidenceLines(resumeQuote);
  const namedRules = rules.filter((rule) => rule.key === key || rule.pattern.test(label.normalize("NFKC")));
  const namedTechnologies = frontendTechnologies([label], resumeLines);
  if (namedRules.length || namedTechnologies.length) {
    return namedRules.every((rule) => rule.pattern.test(jdQuote.normalize("NFKC")) &&
      findQuote(resumeLines, rule, { resume: true })) &&
      namedTechnologies.every((item) => item.resumeQuote) &&
      frontendTechnologies([label], [jdQuote]).every((item) => item.resumeQuote);
  }
  // A distinct, directly evidenced skill can share a JD sentence with a frontend requirement.
  if (label.length >= 2 && jdQuote.includes(label) && resumeQuote.includes(label)) return true;
  // A model can use an arbitrary key and paraphrase the label. The JD quote still
  // identifies the required technology (for example, “桌面开发” quoting Electron).
  return rules.filter((rule) => rule.pattern.test(jdQuote.normalize("NFKC")))
    .every((rule) => findQuote(resumeLines, rule, { resume: true })) &&
    frontendTechnologies([jdQuote], resumeLines).every((item) => item.resumeQuote);
}

function trackFromTitle(role: string): Exclude<TrackId, "general"> | undefined {
  if (/推理优化|模型量化|算子|\bcuda\b|\btriton\b|高性能计算|ai\s*(?:infra|性能优化)|推理框架/i.test(role)) return "ai-perf";
  if (/分布式存储|存储架构|存储系统|数据库内核/i.test(role)) return "distributed-storage";
  // Where a title mentions multiple teams, prefer the named occupation to an aside.
  const occupation = role.match(/前端|客户端|后端|服务端|\b(?:front[ -]?end|back[ -]?end)\b/i)?.[0];
  if (occupation && /前端|客户端|front/i.test(occupation)) return "frontend-client";
  if (/\b(?:agent|rag)\b|大模型应用|ai\s*应用|llm\s*应用/i.test(role)) return "ai-app";
  if (occupation) return "platform-backend";
  if (/\b(?:react|vue|electron)\b/i.test(role)) return "frontend-client";
}

/**
 * Analyze JD primary/secondary tracks, match evidence against raw resume text,
 * and surface strict risk isolations (e.g., never misrepresent LLM API usage as GPU/kernel inference optimization).
 */
export function analyzeJdGap(
  resumeText: string,
  jdText: string,
  role = "",
): JdGapAnalysis {
  const jdLines = evidenceLines(jdText);
  const roleLine = role.trim();
  const requirements = roleLine ? [...jdLines, roleLine] : jdLines;
  const resumeLines = evidenceLines(resumeText);
  const backendRole = backendContext.test(roleLine) && !frontendContext.test(roleLine);

  const trackScores = new Map<Exclude<TrackId, "general">, number>([
    ["ai-app", 0],
    ["ai-perf", 0],
    ["distributed-storage", 0],
    ["platform-backend", 0],
    ["frontend-client", 0],
  ]);

  const matchedCapabilities: CapabilityEvidence[] = [];
  const missingCapabilities: CapabilityEvidence[] = [];

  for (const rule of CAPABILITY_RULES) {
    const jdQuote = findQuote(requirements, rule, { backendRole });
    if (!jdQuote) continue;
    trackScores.set(rule.track, (trackScores.get(rule.track) ?? 0) + 1);
    const resumeQuote = findQuote(resumeLines, rule, { resume: true });
    if (resumeQuote) {
      matchedCapabilities.push({
        key: rule.key,
        label: rule.label,
        track: rule.track,
        jdQuote,
        resumeQuote,
      });
    } else {
      missingCapabilities.push({
        key: rule.key,
        label: rule.label,
        track: rule.track,
        jdQuote,
      });
    }
  }

  for (const evidence of frontendTechnologies(requirements, resumeLines)) {
    trackScores.set("frontend-client", (trackScores.get("frontend-client") ?? 0) + 1);
    (evidence.resumeQuote ? matchedCapabilities : missingCapabilities).push(evidence);
  }

  // A named occupation takes priority over incidental tools from collaborating teams.
  const roleNorm = role.normalize("NFKC");
  const titleTrack = trackFromTitle(roleNorm);
  if (!titleTrack && /架构师|平台|\b(?:golang|java|node)\b/i.test(roleNorm)) {
    trackScores.set(
      "platform-backend",
      (trackScores.get("platform-backend") ?? 0) + 1,
    );
  }

  const rankedTracks = [...trackScores.entries()]
    .filter(([, score]) => score > 0)
    .sort((a, b) => b[1] - a[1]);

  const primaryTrack: TrackId = titleTrack ?? (rankedTracks.length ? rankedTracks[0][0] : "general");
  const secondaryTracks = rankedTracks.filter(([id]) => id !== primaryTrack).slice(0, 2).map(([id]) => ({
    id,
    label: TRACK_LABELS[id],
  }));

  const primaryMatched = matchedCapabilities.filter(
    (item) => item.track === primaryTrack,
  );
  const primaryMissing = missingCapabilities.filter(
    (item) => item.track === primaryTrack,
  );

  const riskIsolations: string[] = [];
  const recommendedPositioning: string[] = [];

  // Strict Risk Isolation 1: AI Inference Performance Optimization
  const jdRequiresAiPerf =
    primaryTrack === "ai-perf" ||
    missingCapabilities.some((item) => item.track === "ai-perf");
  const resumeHasAiPerf = matchedCapabilities.some(
    (item) => item.track === "ai-perf",
  );
  if (jdRequiresAiPerf && !resumeHasAiPerf) {
    riskIsolations.push(
      "【AI 性能优化风险隔离】目标岗位涉及模型量化、算子、通信或推理框架底层优化，当前简历未见相关代码证据；严禁将调用大模型 API 或应用层缓存包装成「模型推理优化」，不建议主打 AI 性能优化岗位。",
    );
  }

  // Strict Risk Isolation 2: Distributed Storage / Consensus
  const jdRequiresDistStorage =
    primaryTrack === "distributed-storage" ||
    missingCapabilities.some((item) => item.track === "distributed-storage");
  const resumeHasDistStorage = matchedCapabilities.some(
    (item) => item.track === "distributed-storage",
  );
  if (jdRequiresDistStorage && !resumeHasDistStorage) {
    riskIsolations.push(
      "【分布式存储风险隔离】当前简历未见数据分片、多副本、共识协议或大规模分布式存储证据；不建议硬包装成大规模分布式存储架构，应保守表达为「数据访问、索引优化、单机一致性与平台工程能力」。",
    );
  }

  // Strict Risk Isolation 3: RAG Vector Search Gap inside AI App track
  if (
    missingCapabilities.some((item) => item.key === "rag-retrieval") &&
    matchedCapabilities.some((item) => item.track === "ai-app")
  ) {
    riskIsolations.push(
      "【RAG 证据缺口提醒】目标 JD 提及向量检索/Embedding/Rerank，但当前简历未见向量库检索证据；可突出 Agent Tool Use、Workflow 与护栏能力，切忌把普通网页/文档读取硬写为完整 RAG 检索链路。",
    );
  }

  let fitLevel: FitLevel;
  if (
    (primaryTrack === "ai-perf" && !resumeHasAiPerf) ||
    (primaryTrack === "distributed-storage" && !resumeHasDistStorage)
  ) {
    fitLevel = "mismatch_warning";
  } else if (primaryTrack === "general") {
    fitLevel =
      matchedCapabilities.length >= 2 || missingCapabilities.length === 0
        ? "partial_fit"
        : "mismatch_warning";
  } else {
    const primaryTotal = primaryMatched.length + primaryMissing.length;
    const ratio = primaryTotal > 0 ? primaryMatched.length / primaryTotal : 0;
    if (primaryMatched.length >= 2 && ratio >= 0.6) {
      fitLevel = "strong_fit";
    } else if (matchedCapabilities.length >= 1) {
      fitLevel = "partial_fit";
    } else {
      fitLevel = "mismatch_warning";
    }
  }

  if (fitLevel === "strong_fit") {
    recommendedPositioning.push(
      `核心赛道高度契合（${TRACK_LABELS[primaryTrack]}），建议将其作为主打方向，围绕已有原文证据展开技术决策与 Trade-off。`,
    );
  } else if (fitLevel === "partial_fit") {
    recommendedPositioning.push(
      `存在可迁移匹配项，但仍有 ${missingCapabilities.length} 项 JD 核心要求缺少简历证据；建议克制定位、只突出已证实能力，将缺口列入面试预案而非硬写入简历。`,
    );
  } else {
    recommendedPositioning.push(
      `目标 JD 主赛道（${TRACK_LABELS[primaryTrack]}）与简历当前核心证据偏差较大，不建议硬包装主打；如需投递，务必主动降调边界并聚焦可迁移的工程基础。`,
    );
  }

  if (matchedCapabilities.length > 0) {
    recommendedPositioning.push(
      `优先强化已证实能力：${matchedCapabilities
        .slice(0, 4)
        .map((c) => c.label)
        .join("、")}。`,
    );
  }
  if (missingCapabilities.length > 0) {
    recommendedPositioning.push(
      `需确认补充或明确留白的能力：${missingCapabilities
        .slice(0, 4)
        .map((c) => c.label)
        .join("、")}。`,
    );
  }

  const fitSummary =
    fitLevel === "strong_fit"
      ? `强匹配：主赛道「${TRACK_LABELS[primaryTrack]}」命中 ${primaryMatched.length} 项核心能力证据。`
      : fitLevel === "partial_fit"
        ? `部分匹配：命中 ${matchedCapabilities.length} 项能力，缺失 ${missingCapabilities.length} 项 JD 证据，建议克制表达并核对缺口。`
        : `赛道预警：目标偏向「${TRACK_LABELS[primaryTrack]}」，关键底层证据缺失，不建议硬包装主打。`;

  return {
    primaryTrack,
    primaryTrackLabel: TRACK_LABELS[primaryTrack],
    secondaryTracks,
    fitLevel,
    fitSummary,
    matchedCapabilities,
    missingCapabilities,
    riskIsolations,
    recommendedPositioning,
  };
}
