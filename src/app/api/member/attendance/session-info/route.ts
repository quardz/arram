import { NextResponse } from "next/server";
import { requireAdminActor } from "@/lib/impersonate";
import { getPayloadClient } from "@/lib/payload";

// Admin-only lookup used by the New campaign form's strict mode: confirms a
// session ID exists and shows its name, district and present count.
export async function GET(req: Request) {
  const admin = await requireAdminActor();
  if (!admin) return NextResponse.json({ ok: false, error: "forbidden" }, { status: 403 });
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ ok: false, error: "bad_session" }, { status: 400 });

  const payload = await getPayloadClient();
  const ev = await payload.findByID({ collection: "events", id, overrideAccess: true, depth: 1 }).catch(() => null);
  if (!ev || (ev as { kind?: string }).kind === "campaign_parent")
    return NextResponse.json({ ok: false, error: "bad_session" }, { status: 404 });

  const node = (ev as { geoNode?: unknown }).geoNode;
  const district = node && typeof node === "object" ? ((node as { name?: string }).name ?? null) : null;
  const present = (await payload.count({
    collection: "attendance", overrideAccess: true,
    where: { and: [{ event: { equals: id } }, { present: { equals: true } }] },
  })).totalDocs;

  return NextResponse.json({ ok: true, id, name: ev.name, district, present });
}
