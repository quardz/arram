import type { Payload } from "payload";
import { presentPersonIdsForFunnel } from "@/lib/campaign";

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

const inc = (m: Map<number, number>, k: number) => m.set(k, (m.get(k) || 0) + 1);

/** District-wise funnel report for a campaign: its source (funnelParent —
 *  a whole campaign or, in strict mode, one session) vs. the campaign itself.
 *  Bulk-loads the geo tree, people and attendance once (a handful of queries)
 *  instead of querying per session. */
export async function funnelReport(payload: Payload, campaignId: number): Promise<FunnelReport | null> {
  const campaign = (await payload.findByID({ collection: "events", id: campaignId, overrideAccess: true, depth: 0 }).catch(() => null)) as Ev | null;
  if (!campaign) return null;

  // Sessions on both sides of the funnel.
  const childrenOf = async (id: number) =>
    (await payload.find({
      collection: "events", overrideAccess: true, depth: 0, limit: 5000, pagination: false,
      where: { parentEvent: { equals: id } },
    })).docs as unknown as Ev[];

  let source: FunnelReport["source"] = null;
  let srcSessions: Ev[] = [];
  const srcId = rel(campaign.funnelParent);
  if (srcId != null) {
    const src = (await payload.findByID({ collection: "events", id: srcId, overrideAccess: true, depth: 0 }).catch(() => null)) as Ev | null;
    if (src) {
      srcSessions = src.kind === "campaign_parent" ? await childrenOf(src.id) : [src];
      source = { id: src.id, name: src.name, kind: String(src.kind), sessions: srcSessions.length };
    }
  }
  const ownSessions: Ev[] = campaign.kind === "campaign_parent" ? await childrenOf(campaign.id) : [campaign];

  // Geo tree → districts under any node (memoised, in memory).
  const geo = await payload.find({
    collection: "geoNodes", overrideAccess: true, depth: 0, limit: 100000, pagination: false,
    select: { name: true, level: true, parent: true },
  });
  const nodeLevel = new Map<number, string>();
  const nodeName = new Map<number, string>();
  const kids = new Map<number, number[]>();
  for (const n of geo.docs as unknown as { id: number; name?: string; level?: string; parent?: unknown }[]) {
    nodeLevel.set(n.id, String(n.level ?? ""));
    nodeName.set(n.id, String(n.name ?? n.id));
    const p = rel(n.parent);
    if (p != null) { if (!kids.has(p)) kids.set(p, []); kids.get(p)!.push(n.id); }
  }
  const underMemo = new Map<number, number[]>();
  const districtsUnder = (node: number): number[] => {
    if (underMemo.has(node)) return underMemo.get(node)!;
    let out: number[];
    const lvl = nodeLevel.get(node);
    if (lvl === "district") out = [node];
    else if (lvl === "state") out = [...nodeLevel].filter(([, l]) => l === "district").map(([id]) => id);
    else {
      out = [];
      let frontier = [node];
      while (frontier.length) {
        const next: number[] = [];
        for (const f of frontier) for (const k of kids.get(f) || []) {
          if (nodeLevel.get(k) === "district") out.push(k); else next.push(k);
        }
        frontier = next;
      }
    }
    underMemo.set(node, out);
    return out;
  };

  // Everyone's district, once.
  const ppl = await payload.find({
    collection: "people", overrideAccess: true, depth: 0, limit: 1000000, pagination: false,
    select: { geoNode: true },
  });
  const personDistrict = new Map<number, number>();
  const peopleIn = new Map<number, number[]>();
  for (const p of ppl.docs as unknown as { id: number; geoNode?: unknown }[]) {
    const d = rel(p.geoNode);
    if (d == null) continue;
    personDistrict.set(p.id, d);
    if (!peopleIn.has(d)) peopleIn.set(d, []);
    peopleIn.get(d)!.push(p.id);
  }

  // Present attendance for every session involved, in one query.
  const presentBy = new Map<number, Set<number>>();
  const allIds = [...new Set([...srcSessions, ...ownSessions].map((s) => s.id))];
  if (allIds.length) {
    const at = await payload.find({
      collection: "attendance", overrideAccess: true, depth: 0, limit: 1000000, pagination: false,
      where: { and: [{ event: { in: allIds } }, { present: { equals: true } }] },
      select: { person: true, event: true },
    });
    for (const a of at.docs as unknown as { person?: unknown; event?: unknown }[]) {
      const e = rel(a.event), p = rel(a.person);
      if (e == null || p == null) continue;
      if (!presentBy.has(e)) presentBy.set(e, new Set());
      presentBy.get(e)!.add(p);
    }
  }

  // Funnel sets, computed once per funnel source.
  const funnelMemo = new Map<number, Set<number>>();
  const funnelOf = async (id: number) => {
    if (!funnelMemo.has(id)) funnelMemo.set(id, await presentPersonIdsForFunnel(payload, id));
    return funnelMemo.get(id)!;
  };

  /** Same rule as listAttendees: people in the session's districts, narrowed by
   *  its own funnel if any, plus anyone already marked present there. */
  const tally = async (sessions: Ev[], poolOut: Map<number, number>, presentOut: Map<number, number>) => {
    for (const s of sessions) {
      const node = rel(s.geoNode);
      const pres = presentBy.get(s.id) ?? new Set<number>();
      const fp = rel(s.funnelParent);
      const funnel = fp != null ? await funnelOf(fp) : null;
      for (const d of node != null ? districtsUnder(node) : []) {
        for (const pid of peopleIn.get(d) || []) {
          if (funnel && !funnel.has(pid) && !pres.has(pid)) continue;
          inc(poolOut, d);
        }
      }
      for (const pid of pres) {
        const d = personDistrict.get(pid);
        if (d != null) inc(presentOut, d);
      }
    }
  };

  const sourcePool = new Map<number, number>(), sourcePresent = new Map<number, number>();
  const eligible = new Map<number, number>(), present = new Map<number, number>();
  await tally(srcSessions, sourcePool, sourcePresent);
  await tally(ownSessions, eligible, present);

  const ids = new Set<number>([...sourcePool.keys(), ...sourcePresent.keys(), ...eligible.keys(), ...present.keys()]);
  const rows: FunnelRow[] = [...ids].map((d) => ({
    districtId: d, name: nodeName.get(d) ?? String(d),
    sourcePool: sourcePool.get(d) || 0, sourcePresent: sourcePresent.get(d) || 0,
    eligible: eligible.get(d) || 0, present: present.get(d) || 0,
  })).sort((a, b) => a.name.localeCompare(b.name));
  const totals = rows.reduce((t, r) => ({
    sourcePool: t.sourcePool + r.sourcePool, sourcePresent: t.sourcePresent + r.sourcePresent,
    eligible: t.eligible + r.eligible, present: t.present + r.present,
  }), { sourcePool: 0, sourcePresent: 0, eligible: 0, present: 0 });

  return { campaign: { id: campaign.id, name: campaign.name }, source, rows, totals };
}
