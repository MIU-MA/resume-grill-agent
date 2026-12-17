import { bossMatchStrategy, bossStrategies } from "./boss-strategy.js";

type Bucket = {id:string; name:string; sent:number; recorded:number; replies:number};
const bucket = (id:string,name:string): Bucket => ({id,name,sent:0,recorded:0,replies:0});

/** Count verified deliveries once. No inference from receipts, waiting state or free-form notes. */
export function bossResponseStats(
  deliveries: {id:string; status:string; resumeId:string; resumeName:string}[],
  followups: {applicationId:string; channel:string; reply?: boolean}[],
  strategies: Map<string,string>,
) {
  const replies = new Map(followups.filter(f => f.channel === "boss").map(f => [f.applicationId,f.reply]));
  const seen = new Set<string>();
  const total = bucket("all","全部");
  const resumes = new Map<string,Bucket>(), modes = new Map<string,Bucket>();
  const group = (groups:Map<string,Bucket>, id:string, name:string) => {
    if (!groups.has(id)) groups.set(id,bucket(id,name));
    return groups.get(id)!;
  };
  for (const delivery of deliveries) {
    if (delivery.status !== "finished" || seen.has(delivery.id)) continue;
    seen.add(delivery.id);
    const reply = replies.get(delivery.id);
    const strategy = bossMatchStrategy.safeParse(strategies.get(delivery.id)).data;
    for (const row of [total,group(resumes,delivery.resumeId || delivery.id,delivery.resumeName || "未记录版本"),
      group(modes,strategy ?? "other",strategy ? bossStrategies[strategy].label : "手工或未记录策略")]) {
      row.sent++;
      if (reply !== undefined) row.recorded++;
      if (reply) row.replies++;
    }
  }
  const result = (row:Bucket) => ({...row, unrecorded:row.sent-row.recorded,
    rate:row.recorded ? Math.round(1000*row.replies/row.recorded)/10 : null});
  return {total:result(total),resumes:[...resumes.values()].map(result),strategies:[...modes.values()].map(result)};
}
