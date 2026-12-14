import type { Payload } from "payload";
import { districtIdsUnder, presentPersonIdsForFunnel } from "@/lib/campaign";

const rel = (v: unknown): number | undefined =>
  v == null ? undefined : typeof v === "object" ? (v as { id?: number }).id : (v as number);

type Ev = { id: number; name: string; kind?: string | null; geoNode?: unknown; funnelParent?: unknown; parentEvent?: unknown };

export type FunnelRow = {
  districtId: number;
  name: string;
  sourcePool: number;     // people listed in the source session(s) for this district
  sourcePresent: number;  // of those, marked present
  eligible: number;       // pool of this campaign in this district
  present: number;        // marked present in this campaign's district session
};

export type FunnelReport = {
  campaign: { id: number; name: string };
  source: { id: number; name: string; kind: string; sessions: number } | null;
  rows: FunnelRow[];
  totals: Omit<FunnelRow, "districtId" | "name">;
};

/** person id → district geoNode id, for a set of people (chunked). */
async function districtsOf(payload: Payload, ids: number[]): Promise<Map<number, number>> {
  const map = new Map<number, number>();
  const all = [...new Set(ids)];
  for (let i = 0; i < all.length; i += 500) {
    const chunk = all.slice(i, i + 500);
    const r = await payload.find({
      collection: "people", overrideAccess: true, depth: 0, limit: chunk.length, pagination: false,
      where: { id: { in: chunk } }, select: { geoNode: true },
    });
    for (const p of r.docs) {
      const d = rel((p as { geoNode?: unknown }).geoNode);
      if (d != null) map.set(p.id as number, d);
    }
  }
  return map;
}

async function presentIn(payload: Payload, eventIds: number[]): Promise<Set<number>> {
  const s = new Set<number>();
  if (!eventIds.length) return s;
  const at = await payload.find({
    collection: "attendance", overrideAccess: true, depth: 0, limit: 100000, pagination: false,
    where: { and: [{ event: { in: eventIds } }, { present: { equals: true } }] }, select: { person: true },
  });
  for (const a of at.docs) {
    const pid = rel((a as { person?: unknown }).person);
    if (pid != null) s.add(pid);
  }
  return s;
}

/** The people a session lists (same rule as listAttendees): everyone in the
 *  districts under its node, narrowed by its own funnel if it has one, plus
 *  anyone already marked present there. Returns person → district. */
async function sessionPool(payload: Payload, ev: Ev, present: Set<number>): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  const node = rel(ev.geoNode);
  if (!node) return out;
  const districts = await districtIdsUnder(payload, node);
  if (!districts.length) return out;
  const fp = rel(ev.funnelParent);
  const funnel = fp != null ? await presentPersonIdsForFunnel(payload, fp) : null;
  const ppl = await payload.find({
    collection: "people", overrideAccess: true, depth: 0, limit: 100000, pagination: false,
    where: { geoNode: { in: districts } }, select: { geoNode: true },
  });
  for (const p of ppl.docs) {
    const pid = p.id as number;
    if (funnel && !funnel.has(pid) && !present.has(pid)) continue;
    const d = rel((p as { geoNode?: unknown }).geoNode);
    if (d != null) out.set(pid, d);
  }
  return out;
}

const inc = (m: Map<number, number>, k: number) => m.set(k, (m.get(k) || 0) + 1);

/** District-wise funnel report for a campaign: its source (funnelParent —
 *  a whole campaign or, in strict mode, one session) vs. the campaign itself. */
export async function funnelReport(payload: Payload, campaignId: number): Promise<FunnelReport | null> {
  const campaign = (await payload.findByID({ collection: "events", id: campaignId, overrideAccess: true, depth: 0 }).catch(() => null)) as Ev | null;
  if (!campaign) return null;

  const sourcePool = new Map<number, number>();
  const sourcePresent = new Map<number, number>();
  let source: FunnelReport["source"] = null;
  const srcId = rel(campaign.funnelParent);
  if (srcId != null) {
    const src = (await payload.findByID({ collection: "events", id: srcId, overrideAccess: true, depth: 0 }).catch(() => null)) as Ev | null;
    if (src) {
      const srcSessions: Ev[] = src.kind === "campaign_parent"
        ? ((await payload.find({ collection: "events", overrideAccess: true, depth: 0, limit: 5000, pagination: false, where: { parentEvent: { equals: src.id } } })).docs as unknown as Ev[])
        : [src];
      source = { id: src.id, name: src.name, kind: String(src.kind), sessions: srcSessions.length };
      for (const s of srcSessions) {
        const pres = await presentIn(payload, [s.id]);
        const pool = await sessionPool(payload, s, pres);
        for (const d of pool.values()) inc(sourcePool, d);
        const missing = [...pres].filter((p) => !pool.has(p));
        const extra = missing.length ? await districtsOf(payload, missing) : new Map<number, number>();
        for (const p of pres) {
          const d = pool.get(p) ?? extra.get(p);
          if (d != null) inc(sourcePresent, d);
        }
      }
    }
  }

  // This campaign: eligible by the person's district, present by the session's district.
  const eligible = new Map<number, number>();
  const present = new Map<number, number>();
  const sessions = (await payload.find({
    collection: "events", overrideAccess: true, depth: 0, limit: 5000, pagination: false,
    where: { parentEvent: { equals: campaign.id } },
  })).docs as unknown as Ev[];
  const isCampaign = campaign.kind === "campaign_parent";
  const own: Ev[] = isCampaign ? sessions : [campaign];
  for (const s of own) {
    const pres = await presentIn(payload, [s.id]);
    const pool = await sessionPool(payload, s, pres);
    for (const d of pool.values()) inc(eligible, d);
    const missing = [...pres].filter((p) => !pool.has(p));
    const extra = missing.length ? await districtsOf(payload, missing) : new Map<number, number>();
    for (const p of pres) {
      const d = pool.get(p) ?? extra.get(p);
      if (d != null) inc(present, d);
    }
  }

  const ids = new Set<number>([...sourcePool.keys(), ...sourcePresent.keys(), ...eligible.keys(), ...present.keys()]);
  const names = new Map<number, string>();
  if (ids.size) {
    const g = await payload.find({
      collection: "geoNodes", overrideAccess: true, depth: 0, limit: ids.size, pagination: false,
      where: { id: { in: [...ids] } }, select: { name: true },
    });
    for (const n of g.docs) names.set(n.id as number, String((n as { name?: string }).name ?? n.id));
  }
  const rows: FunnelRow[] = [...ids].map((d) => ({
    districtId: d, name: names.get(d) ?? String(d),
    sourcePool: sourcePool.get(d) || 0, sourcePresent: sourcePresent.get(d) || 0,
    eligible: eligible.get(d) || 0, present: present.get(d) || 0,
  })).sort((a, b) => a.name.localeCompare(b.name));
  const totals = rows.reduce((t, r) => ({
    sourcePool: t.sourcePool + r.sourcePool, sourcePresent: t.sourcePresent + r.sourcePresent,
    eligible: t.eligible + r.eligible, present: t.present + r.present,
  }), { sourcePool: 0, sourcePresent: 0, eligible: 0, present: 0 });

  return { campaign: { id: campaign.id, name: campaign.name }, source, rows, totals };
}
