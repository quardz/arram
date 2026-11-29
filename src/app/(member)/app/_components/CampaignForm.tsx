"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type Campaign = { id: number; name: string };
type SessionInfo = { ok: boolean; id?: number; name?: string; district?: string | null; present?: number };

/** All times are entered in IST (the app is Tamil Nadu only); we attach the
 *  +05:30 offset so the stored instant is unambiguous regardless of server tz. */
function istToIso(local: string): string | null {
  if (!local) return null;
  const d = new Date(`${local}:00+05:30`);
  return isNaN(+d) ? null : d.toISOString();
}

export default function CampaignForm({ campaigns, m }: { campaigns: Campaign[]; m: Record<string, string> }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [funnelParentId, setFunnelParentId] = useState("");
  // Strict mode: pool = people present in ONE specific session (by ID).
  const [strict, setStrict] = useState(false);
  const [sessionId, setSessionId] = useState("");
  const [sessionInfo, setSessionInfo] = useState<SessionInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    setSessionInfo(null);
    if (!strict || !/^\d+$/.test(sessionId.trim())) return;
    let cancelled = false;
    setChecking(true);
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/member/attendance/session-info?id=${sessionId.trim()}`);
        const d = (await r.json()) as SessionInfo;
        if (!cancelled) setSessionInfo(d);
      } catch {
        if (!cancelled) setSessionInfo({ ok: false });
      } finally {
        if (!cancelled) setChecking(false);
      }
    }, 400);
    return () => { cancelled = true; clearTimeout(t); setChecking(false); };
  }, [strict, sessionId]);

  const windowOk = name.trim() && start && end && istToIso(start) && istToIso(end) && new Date(`${end}:00+05:30`) > new Date(`${start}:00+05:30`);
  const valid = windowOk && (!strict || !!sessionInfo?.ok);

  async function create() {
    if (!valid) { setError(strict && !sessionInfo?.ok ? m.err_bad_session : m.cf_bad); return; }
    setBusy(true); setError("");
    try {
      const r = await fetch("/api/member/attendance/create-campaign", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          startAt: istToIso(start),
          endAt: istToIso(end),
          funnelParentId: strict ? undefined : funnelParentId || undefined,
          funnelSessionId: strict ? Number(sessionId.trim()) : undefined,
        }),
      });
      const d = await r.json();
      if (!r.ok || !d.ok) { setError(m[`err_${d.error}`] || m.err_generic); return; }
      router.push(`/app/attendance/${d.id}`);
    } catch { setError(m.err_generic); } finally { setBusy(false); }
  }

  return (
    <div>
      <label className="asm-fld">{m.cf_name}</label>
      <input className="asm-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={m.cf_name_ph} />

      <label className="asm-fld" style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} />
        {m.cf_strict}
      </label>

      {strict ? (
        <>
          <label className="asm-fld">{m.cf_session_id}</label>
          <input className="asm-input" inputMode="numeric" value={sessionId} onChange={(e) => setSessionId(e.target.value.replace(/[^0-9]/g, ""))} placeholder={m.cf_session_ph} />
          {checking && <p className="asm-helper">{m.cf_session_checking}</p>}
          {!checking && sessionInfo?.ok && (
            <p className="asm-helper">✓ #{sessionInfo.id} · {sessionInfo.name}{sessionInfo.district ? ` · ${sessionInfo.district}` : ""} · {sessionInfo.present} {m.cf_session_present}</p>
          )}
          {!checking && sessionInfo && !sessionInfo.ok && <p className="asm-error">{m.err_bad_session}</p>}
        </>
      ) : (
        <>
          <label className="asm-fld">{m.cf_parent}</label>
          <select className="asm-input asm-select" value={funnelParentId} onChange={(e) => setFunnelParentId(e.target.value)}>
            <option value="">{m.cf_parent_none}</option>
            {campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </>
      )}

      <label className="asm-fld">{m.cf_start}</label>
      <input className="asm-input" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />

      <label className="asm-fld">{m.cf_end}</label>
      <input className="asm-input" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />

      <button className="asm-btn gold" onClick={create} disabled={busy || !valid}>{m.cf_create} ✚</button>
      {error && <p className="asm-error">{error}</p>}
    </div>
  );
}
