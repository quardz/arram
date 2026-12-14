"use client";
import { useEffect, useMemo, useState } from "react";
import { ROLE_VALUES, defaultRoleForLevel } from "@/lib/org";
import ContactButtons from "./ContactButtons";
import PasswordShareButtons from "./PasswordShareButtons";

type Node = { id: number; name: string; nameTamil: string | null; level: string; parentId: number | null };
type Asg = { id: number; nodeId: number; personId: number; name: string; phone: string; role: string; fullTime?: boolean; displayName?: string; password?: string; lastLoginAt?: string | null };
type Props = {
  nodes: Node[]; assignments: Asg[]; isAdmin: boolean;
  lang: "ta" | "en"; roleLabels: Record<string, string>; m: Record<string, string>;
};

export default function OrgChart({ nodes, assignments, isAdmin, lang, roleLabels, m }: Props) {
  const [asg, setAsg] = useState<Asg[]>(assignments);
  const [edit, setEdit] = useState(false);
  const [tab, setTab] = useState<"browse" | "search">("browse");
  const [sq, setSq] = useState("");

  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const childrenBy = useMemo(() => {
    const map = new Map<number | null, Node[]>();
    for (const n of nodes) { const k = n.parentId; if (!map.has(k)) map.set(k, []); map.get(k)!.push(n); }
    return map;
  }, [nodes]);
  const roots = childrenBy.get(null) || nodes.filter((n) => !n.parentId);
  const [currentId, setCurrentId] = useState<number | null>(roots.length === 1 ? roots[0].id : null);

  // URL hash = current unit, so the phone back button walks up the tree.
  useEffect(() => {
    const apply = () => {
      const h = window.location.hash.replace("#", "");
      const id = h ? Number(h) : NaN;
      setCurrentId(h && byId.has(id) ? id : (roots.length === 1 ? roots[0].id : null));
    };
    apply();
    window.addEventListener("hashchange", apply);
    return () => window.removeEventListener("hashchange", apply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byId]);
  const go = (id: number | null) => { window.location.hash = id != null ? String(id) : ""; };

  const lastLoginText = (a: Asg) => {
    if (a.lastLoginAt === undefined) return null; // not an admin viewer
    const label = m.org_last_login || "Last login";
    if (!a.lastLoginAt) return `${label}: ${m.org_never || "Never"}`;
    const d = new Date(a.lastLoginAt);
    const when = d.toLocaleString(lang === "ta" ? "ta-IN" : "en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    return `${label}: ${when}`;
  };

  const nodeLabel = (n: Node) => (lang === "ta" && n.nameTamil ? n.nameTamil : n.name);
  const nodeAlt = (n: Node) => (lang === "ta" ? n.name : n.nameTamil || "");
  const peopleAt = (id: number) => asg.filter((a) => a.nodeId === id);
  const scope = (lvl: string) => m[`role_scope_${lvl}`] || lvl;

  const current = currentId != null ? byId.get(currentId) || null : null;
  const kids = childrenBy.get(currentId ?? null) || [];

  const path: Node[] = [];
  { let c = current; while (c) { path.unshift(c); c = c.parentId != null ? byId.get(c.parentId) || null : null; } }

  // ---- editor sheet ----
  const [sheetNode, setSheetNode] = useState<Node | null>(null);
  const [busy, setBusy] = useState(false);
  const [addName, setAddName] = useState("");
  const [addPhone, setAddPhone] = useState("");
  const [addRole, setAddRole] = useState("");
  const [editId, setEditId] = useState<number | null>(null);
  const [eName, setEName] = useState("");
  const [ePhone, setEPhone] = useState("");
  const [eFullTime, setEFullTime] = useState(false);

  function openSheet(n: Node) { setSheetNode(n); setAddName(""); setAddPhone(""); setAddRole(defaultRoleForLevel(n.level)); setEditId(null); }

  async function doAdd() {
    if (!sheetNode || !addName.trim() || !/^[6-9]\d{9}$/.test(addPhone)) return;
    setBusy(true);
    try {
      const r = await fetch("/api/member/org/assign", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nodeId: sheetNode.id, name: addName, phone: addPhone, role: addRole }) });
      const d = await r.json();
      if (r.ok && d.ok) { setAsg((xs) => [...xs.filter((x) => x.id !== d.assignment.id), d.assignment]); setAddName(""); setAddPhone(""); }
    } finally { setBusy(false); }
  }
  async function doRemove(a: Asg) {
    setBusy(true);
    try {
      const r = await fetch("/api/member/org/unassign", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ assignmentId: a.id }) });
      const d = await r.json();
      if (r.ok && d.ok) setAsg((xs) => xs.filter((x) => x.id !== a.id));
    } finally { setBusy(false); }
  }
  function startEdit(a: Asg) { setEditId(a.id); setEName(a.name); setEPhone(a.phone); setEFullTime(!!a.fullTime); }
  async function doSaveEdit(a: Asg) {
    if (!eName.trim() || !/^[6-9]\d{9}$/.test(ePhone)) return;
    setBusy(true);
    try {
      const r = await fetch("/api/member/org/person", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personId: a.personId, name: eName, phone: ePhone, fullTime: eFullTime }) });
      const d = await r.json();
      if (r.ok && d.ok) { setAsg((xs) => xs.map((x) => x.personId === a.personId ? { ...x, name: eName, phone: ePhone, fullTime: eFullTime } : x)); setEditId(null); }
      else if (d.error === "phone_taken") alert(m.org_phone_taken || "Phone already in use");
    } finally { setBusy(false); }
  }
  const sheetPeople = sheetNode ? peopleAt(sheetNode.id) : [];

  // ---- member roles sheet (attach one member to multiple units) ----
  const [rolesPid, setRolesPid] = useState<number | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  const [nodeQ, setNodeQ] = useState("");
  const [picked, setPicked] = useState<number[]>([]);
  const [assignRole, setAssignRole] = useState("district_organiser");
  const [abusy, setAbusy] = useState(false);

  const memberAsgs = (pid: number) => asg.filter((a) => a.personId === pid);
  const memberOf = (pid: number) => memberAsgs(pid)[0];
  function openRoles(pid: number) { setRolesPid(pid); setAssignOpen(false); setNodeQ(""); setPicked([]); setAssignRole("district_organiser"); }
  const togglePick = (id: number) => setPicked((xs) => xs.includes(id) ? xs.filter((x) => x !== id) : [...xs, id]);

  // Node picker candidates (search by name; hide until the admin types).
  const pickResults = useMemo(() => {
    const t = nodeQ.trim().toLowerCase();
    if (!t) return [] as Node[];
    return nodes.filter((n) => `${nodeLabel(n)} ${n.name} ${n.nameTamil || ""}`.toLowerCase().includes(t)).slice(0, 60);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodeQ, nodes, lang]);

  async function doAssignMulti() {
    if (!rolesPid || !picked.length) return;
    setAbusy(true);
    try {
      const r = await fetch("/api/member/org/assign-multi", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ personId: rolesPid, nodeIds: picked, role: assignRole }) });
      const d = await r.json();
      if (r.ok && d.ok) {
        const t = memberOf(rolesPid);
        setAsg((xs) => {
          const have = new Set(xs.map((a) => a.id));
          const add = (d.created as { id: number; nodeId: number; role: string }[])
            .filter((c) => !have.has(c.id))
            .map((c) => ({ id: c.id, nodeId: c.nodeId, personId: rolesPid, name: t?.name || "", phone: t?.phone || "", role: c.role,
              fullTime: t?.fullTime, displayName: t?.displayName, password: t?.password, lastLoginAt: t?.lastLoginAt }));
          return [...xs, ...add];
        });
        setPicked([]); setNodeQ(""); setAssignOpen(false);
      }
    } finally { setAbusy(false); }
  }

  // Member search across all assignments (name / role / location / phone).
  const results = useMemo(() => {
    const t = sq.trim().toLowerCase();
    if (!t) return [] as Asg[];
    const digits = t.replace(/\D/g, "");
    return asg.filter((a) => {
      const node = byId.get(a.nodeId);
      const roleL = (roleLabels[a.role] || a.role).toLowerCase();
      const nn = (node ? `${nodeLabel(node)} ${node.name} ${node.nameTamil || ""}` : "").toLowerCase();
      return a.name.toLowerCase().includes(t) || (digits && a.phone.includes(digits)) || roleL.includes(t) || nn.includes(t);
    }).slice(0, 100);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sq, asg, byId, roleLabels, lang]);

  return (
    <main className="asm-main org2">
      <div className="org2-bar">
        <div className="org2-title">{m.org_title}</div>
        {isAdmin ? <button className={`org-editbtn ${edit ? "on" : ""}`} onClick={() => setEdit((e) => !e)}>{edit ? m.org_done : m.org_edit}</button> : null}
      </div>

      <div className="asm-seg" style={{ marginBottom: 12 }}>
        <button className={tab === "browse" ? "on" : ""} onClick={() => setTab("browse")}>{m.org_tab_browse}</button>
        <button className={tab === "search" ? "on" : ""} onClick={() => setTab("search")}>{m.org_tab_search}</button>
      </div>

      {tab === "search" && (
        <div className="org2-searchwrap">
          <div className="asm-search">
            <span className="mag" aria-hidden>🔍</span>
            <input className="asm-input" value={sq} onChange={(e) => setSq(e.target.value)} placeholder={m.org_search_ph} autoFocus />
          </div>
          {sq.trim() === "" ? (
            <div className="org-empty" style={{ marginTop: 12 }}>{m.org_search_hint}</div>
          ) : results.length === 0 ? (
            <div className="org-empty" style={{ marginTop: 12 }}>{m.att_none_found}</div>
          ) : (
            <ul className="org2-list">
              {results.map((a) => {
                const node = byId.get(a.nodeId);
                return (
                  <li key={a.id} className="org2-row">
                    <div className="org2-row-main" onClick={() => { go(a.nodeId); setTab("browse"); }}>
                      <div className="org2-row-name">{a.name}</div>
                      <div className="org2-row-sub">{roleLabels[a.role] || a.role}{node ? ` · ${nodeLabel(node)}` : ""} · {a.phone}</div>
                      {isAdmin && lastLoginText(a) ? <div className="org2-row-sub org2-lastlogin">🕐 {lastLoginText(a)}</div> : null}
                    </div>
                    <ContactButtons phone={a.phone} m={m} />
                    {isAdmin && a.password ? <PasswordShareButtons phone={a.phone} name={a.displayName || ""} password={a.password} m={m} /> : null}
                    {isAdmin && edit ? <button className="org2-roles" onClick={(e) => { e.stopPropagation(); openRoles(a.personId); }}>🧩 {m.org_manage_roles}</button> : null}
                    <span className="org2-chev" aria-hidden onClick={() => { go(a.nodeId); setTab("browse"); }}>›</span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {tab === "browse" && (<>
      <div className="org2-crumbs">
        {roots.length > 1 && (
          <button className={`org2-crumb ${current == null ? "on" : ""}`} onClick={() => go(null)}>{m.org_root}</button>
        )}
        {path.map((n, i) => (
          <span key={n.id} className="org2-crumbwrap">
            {(i > 0 || roots.length > 1) ? <span className="org2-sep">›</span> : null}
            <button className={`org2-crumb ${i === path.length - 1 ? "on" : ""}`} onClick={() => go(n.id)}>{nodeLabel(n)}</button>
          </span>
        ))}
      </div>

      {current && (
        <div className="org2-current">
          <div className="org2-cur-head">
            <div className="org2-cur-names">
              <div className="org2-cur-name">{nodeLabel(current)}</div>
              {nodeAlt(current) ? <div className="org2-cur-alt">{nodeAlt(current)}</div> : null}
            </div>
            <span className="org-level">{scope(current.level)}</span>
          </div>
          <div className="org2-people">
            {peopleAt(current.id).length === 0 ? (
              <div className="org-empty">{m.org_no_people}</div>
            ) : peopleAt(current.id).map((p) => (
              <div key={p.id} className="org2-person">
                <span className="org2-pav">{p.name[0]}</span>
                <span className="org2-pinfo"><b>{p.name}</b><small>{p.phone} · {roleLabels[p.role] || p.role}</small>{isAdmin && lastLoginText(p) ? <small className="org2-lastlogin">🕐 {lastLoginText(p)}</small> : null}</span>
                <ContactButtons phone={p.phone} m={m} />
                {isAdmin && p.password ? <PasswordShareButtons phone={p.phone} name={p.displayName || ""} password={p.password} m={m} /> : null}
                {isAdmin && edit ? <button className="org2-roles" onClick={() => openRoles(p.personId)}>🧩 {m.org_manage_roles}</button> : null}
              </div>
            ))}
          </div>
          {isAdmin && edit ? <button className="asm-btn ghost org2-manage" onClick={() => openSheet(current)}>✎ {m.org_manage}</button> : null}
        </div>
      )}

      <div className="org2-kids">
        <div className="org2-kids-h">{m.org_subunits}{kids.length ? ` (${kids.length})` : ""}</div>
        {kids.length === 0 ? (
          <div className="org-empty" style={{ marginTop: 8 }}>{m.org_no_subunits}</div>
        ) : (
          <ul className="org2-list">
            {kids.map((k) => {
              const kp = peopleAt(k.id);
              return (
                <li key={k.id} className="org2-row" onClick={() => go(k.id)}>
                  <div className="org2-row-main">
                    <div className="org2-row-name">{nodeLabel(k)}{nodeAlt(k) ? <span className="org2-row-alt"> · {nodeAlt(k)}</span> : null}</div>
                    <div className="org2-row-sub">
                      {kp.length ? kp.slice(0, 2).map((p) => p.name).join(", ") + (kp.length > 2 ? ` +${kp.length - 2}` : "") : m.org_no_people}
                    </div>
                  </div>
                  {isAdmin && edit ? <button className="org2-rowedit" aria-label="edit" onClick={(e) => { e.stopPropagation(); openSheet(k); }}>✎</button> : null}
                  <span className="org2-chev" aria-hidden>›</span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      </>)}

      {sheetNode ? (
        <>
          <div className="asm-scrim open" onClick={() => setSheetNode(null)} />
          <div className="org-sheet">
            <div className="org-sheet-head">
              <div><b>{nodeLabel(sheetNode)}</b><small>{scope(sheetNode.level)}</small></div>
              <button className="asm-sheet-close" onClick={() => setSheetNode(null)}>✕</button>
            </div>
            <div className="org-sheet-body">
              {sheetPeople.length === 0 ? <p className="asm-note">{m.org_no_people}</p> : sheetPeople.map((a) => (
                <div key={a.id} className="org-erow">
                  {editId === a.id ? (
                    <div className="org-eform">
                      <input className="asm-input" value={eName} onChange={(e) => setEName(e.target.value)} placeholder={m.org_name} />
                      <input className="asm-input" value={ePhone} inputMode="numeric" onChange={(e) => setEPhone(e.target.value.replace(/\D/g, "").slice(0, 10))} placeholder={m.org_phone} />
                      <div className="asm-seg" style={{ maxWidth: 240, marginBottom: 8 }}>
                        <button className={eFullTime ? "on" : ""} onClick={() => setEFullTime(true)}>{m.prof_fulltime}: {m.yes}</button>
                        <button className={!eFullTime ? "on" : ""} onClick={() => setEFullTime(false)}>{m.no}</button>
                      </div>
                      <div className="org-erow-btns">
                        <button className="asm-btn" disabled={busy} onClick={() => doSaveEdit(a)}>{m.org_save}</button>
                        <button className="asm-btn ghost" onClick={() => setEditId(null)}>{m.org_cancel}</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="org-erow-info"><b>{a.name}</b><small>{a.phone} · {roleLabels[a.role] || a.role}</small></div>
                      <div className="org-erow-btns">
                        <button className="org-mini" onClick={() => startEdit(a)}>{m.org_edit_person}</button>
                        <button className="org-mini danger" disabled={busy} onClick={() => doRemove(a)}>{m.org_remove}</button>
                      </div>
                    </>
                  )}
                </div>
              ))}
              <div className="org-add">
                <div className="org-add-h">{m.org_add_person}</div>
                <input className="asm-input" value={addName} onChange={(e) => setAddName(e.target.value)} placeholder={m.org_name} />
                <input className="asm-input" value={addPhone} inputMode="numeric" onChange={(e) => setAddPhone(e.target.value.replace(/\D/g, "").slice(0, 10))} placeholder={m.org_phone} />
                <select className="asm-input asm-select" value={addRole} onChange={(e) => setAddRole(e.target.value)}>
                  {ROLE_VALUES.map((r) => <option key={r} value={r}>{roleLabels[r] || r}</option>)}
                </select>
                <button className="asm-btn" disabled={busy || !addName.trim() || !/^[6-9]\d{9}$/.test(addPhone)} onClick={doAdd}>{m.org_add}</button>
              </div>
            </div>
          </div>
        </>
      ) : null}

      {rolesPid != null ? (() => {
        const mine = memberAsgs(rolesPid);
        const t = mine[0];
        const nm = t ? t.name : "";
        return (
          <>
            <div className="asm-scrim open" onClick={() => setRolesPid(null)} />
            <div className="org-sheet">
              <div className="org-sheet-head">
                <div><b>{nm}</b><small>{t?.phone}{" · "}{m.org_member_roles}</small></div>
                <button className="asm-sheet-close" onClick={() => setRolesPid(null)}>✕</button>
              </div>
              <div className="org-sheet-body">
                <div className="org-add-h">{m.org_current_roles}</div>
                {mine.length === 0 ? <p className="asm-note">{m.org_no_other_roles}</p> : mine.map((a) => {
                  const node = byId.get(a.nodeId);
                  return (
                    <div key={a.id} className="org-erow">
                      <div className="org-erow-info"><b>{roleLabels[a.role] || a.role}</b><small>{node ? nodeLabel(node) : `#${a.nodeId}`}</small></div>
                      <div className="org-erow-btns">
                        <button className="org-mini danger" disabled={busy} onClick={() => doRemove(a)}>{m.org_remove}</button>
                      </div>
                    </div>
                  );
                })}

                {!assignOpen ? (
                  <button className="asm-btn ghost" style={{ marginTop: 14 }} onClick={() => setAssignOpen(true)}>{m.org_assign_more}</button>
                ) : (
                  <div className="org-add" style={{ marginTop: 8 }}>
                    <div className="org-add-h">{m.org_assign_more.replace("＋ ", "")}</div>
                    <p className="asm-note" style={{ marginTop: 0 }}>{m.org_pick_units_hint}</p>
                    <label className="asm-fld" style={{ marginTop: 4 }}>{m.org_role_label}</label>
                    <select className="asm-input asm-select" value={assignRole} onChange={(e) => setAssignRole(e.target.value)}>
                      {ROLE_VALUES.map((r) => <option key={r} value={r}>{roleLabels[r] || r}</option>)}
                    </select>
                    {picked.length > 0 && (
                      <div className="org-chips">
                        {picked.map((id) => { const n = byId.get(id); return (
                          <span key={id} className="org-chip" onClick={() => togglePick(id)}>{n ? nodeLabel(n) : `#${id}`} ✕</span>
                        ); })}
                      </div>
                    )}
                    <div className="asm-search" style={{ marginTop: 8 }}>
                      <span className="mag" aria-hidden>🔍</span>
                      <input className="asm-input" value={nodeQ} onChange={(e) => setNodeQ(e.target.value)} placeholder={m.org_search_units} />
                    </div>
                    <ul className="org-pick-list">
                      {pickResults.map((n) => {
                        const on = picked.includes(n.id);
                        return (
                          <li key={n.id} className={`org-pick ${on ? "on" : ""}`} onClick={() => togglePick(n.id)}>
                            <span className="org-pick-box">{on ? "☑" : "☐"}</span>
                            <span className="org-pick-name">{nodeLabel(n)}<small>{scope(n.level)}</small></span>
                          </li>
                        );
                      })}
                    </ul>
                    <button className="asm-btn" disabled={abusy || !picked.length} onClick={doAssignMulti}>
                      {m.org_assign_units}{picked.length ? ` (${picked.length})` : ""}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </>
        );
      })() : null}
    </main>
  );
}
