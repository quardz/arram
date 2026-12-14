import { notFound, redirect } from "next/navigation";
import { getLang, tr } from "@/lib/i18n";
import { getCurrentMember, isAdmin } from "@/lib/member";
import { getPayloadClient } from "@/lib/payload";
import { funnelReport } from "@/lib/funnelReport";
import AppBar from "../../../../_components/AppBar";

export const dynamic = "force-dynamic";

/** Admin-only district-wise funnel report: source session(s) vs this campaign. */
export default async function FunnelReportPage({ params }: { params: Promise<{ id: string }> }) {
  const member = await getCurrentMember();
  if (!member) redirect("/app/login");
  if (!isAdmin(member)) redirect("/app/attendance");
  const { id } = await params;
  const lang = await getLang();
  const payload = await getPayloadClient();
  const rep = await funnelReport(payload, Number(id));
  if (!rep) notFound();

  const primary = member.assignments[0];
  const pnode = typeof primary?.geoNode === "object" ? (primary.geoNode as { name?: string }) : null;
  const uname = member.person.name && member.person.name !== "multiple" ? member.person.name : member.person.phone;
  const urole = primary ? `${tr(lang, `role_${primary.role}`)}${pnode?.name ? ` · ${pnode.name}` : ""}` : "";
  const src = rep.source ? `#${rep.source.id}` : "—";
  const cur = `#${rep.campaign.id}`;
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");

  return (
    <>
      <AppBar lang={lang} backHref={`/app/attendance/campaign/${rep.campaign.id}`} backLabel={rep.campaign.name} loggedIn nav isAdmin userName={uname} userRole={urole} />
      <main className="asm-main wide">
        <div className="asm-hero">
          <h1>{tr(lang, "rpt_title")}</h1>
          <p>
            {rep.campaign.name} ({cur})
            {rep.source ? <> · {tr(lang, "rpt_source")}: {rep.source.name} (#{rep.source.id}{rep.source.kind === "campaign_parent" ? `, ${rep.source.sessions} ${tr(lang, "rpt_sessions")}` : ""})</> : null}
          </p>
        </div>
        <div className="asm-rpt-wrap">
          <table className="asm-rpt">
            <thead>
              <tr>
                <th>{tr(lang, "rpt_district")}</th>
                <th>{src} {tr(lang, "rpt_total")}</th>
                <th>{src} {tr(lang, "rpt_attended")}</th>
                <th>{cur} {tr(lang, "rpt_eligible")}</th>
                <th>{cur} {tr(lang, "rpt_present")}</th>
                <th>%</th>
              </tr>
            </thead>
            <tbody>
              {rep.rows.map((r) => (
                <tr key={r.districtId}>
                  <td>{r.name}</td>
                  <td>{r.sourcePool}</td>
                  <td>{r.sourcePresent}</td>
                  <td>{r.eligible}</td>
                  <td>{r.present}</td>
                  <td>{pct(r.present, r.eligible)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td>{tr(lang, "rpt_totals")}</td>
                <td>{rep.totals.sourcePool}</td>
                <td>{rep.totals.sourcePresent}</td>
                <td>{rep.totals.eligible}</td>
                <td>{rep.totals.present}</td>
                <td>{pct(rep.totals.present, rep.totals.eligible)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p className="asm-note">{tr(lang, "rpt_note")}</p>
      </main>
    </>
  );
}
