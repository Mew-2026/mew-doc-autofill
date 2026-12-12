"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { Screenshot } from "@/lib/images";
import { FIELDS, KINDS, PACKS, STREAMS, TABLES, kindsFor, type Kind, type Pack, type Row, type Stream, type TableName } from "@/lib/fields";

const MAX_UPLOAD = 4.4 * 1024 * 1024; // Vercel function request limit is 4.5 MB
const KEY_STORE = "mew-autofill-key";
const AI_KEY_STORE = "mew-anthropic-key"; // localStorage: stays on this computer until removed

// Which documents in a pack use which fields, so the form can say where each value goes.
const USED_IN: Record<string, Kind[]> = {
  recycler_name: ["contract", "consent-letter", "undertaking", "transfer-letter", "indemnity", "board-resolution", "authorisation-letter"],
  recycler_gstin: ["contract", "undertaking"],
  recycler_address: ["contract", "undertaking", "authorisation-letter"],
  entity_type: ["contract", "board-resolution", "authorisation-letter"],
  recycler_pan: ["authorisation-letter"],
  recycler_email: ["contract"],
  signatory_name: ["contract", "consent-letter", "undertaking", "board-resolution", "authorisation-letter"],
  signatory_designation: ["contract", "consent-letter", "undertaking", "authorisation-letter"],
  signatory_phone: ["contract", "consent-letter"],
  signatory_email: ["contract", "consent-letter"],
  authorization_no: ["consent-letter", "transfer-letter"],
  unit_place: ["consent-letter", "transfer-letter", "indemnity"],
  authorization_date: ["consent-letter", "transfer-letter"],
  authorization_valid_till: ["transfer-letter"],
  cto_no: ["undertaking"],
  registration_no: ["consent-letter", "transfer-letter", "indemnity"],
  registration_date: ["consent-letter"],
  validity_years: ["consent-letter", "transfer-letter"],
  capacity_mt: ["consent-letter"],
  available_credits_mt: ["consent-letter"],
  producer_name: ["consent-letter", "undertaking", "transfer-letter", "indemnity"],
  producer_address: ["undertaking", "indemnity"],
  transfer_date: ["indemnity"],
  quantity_mt: ["consent-letter", "undertaking", "transfer-letter"],
  letter_date: ["consent-letter", "undertaking", "transfer-letter", "indemnity", "authorisation-letter"],
  contract_day: ["contract"],
  contract_month: ["contract"],
};

const emptyFields = () => Object.fromEntries(FIELDS.map((f) => [f.key, ""])) as Record<string, string>;
const emptyTables = () => ({ purchases: [], sales: [], certificates: [], transactions: [] }) as Record<TableName, Row[]>;

export default function Page() {
  const [key, setKey] = useState("");
  const [keyInput, setKeyInput] = useState("");
  const [stream, setStream] = useState<Stream>("battery");
  const [pack, setPack] = useState<Pack>("contract");
  const [kinds, setKinds] = useState<Kind[]>(Object.keys(KINDS) as Kind[]);
  const [screenshots, setScreenshots] = useState<Screenshot[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [extraNotes, setExtraNotes] = useState("");
  const [fields, setFields] = useState<Record<string, string>>(emptyFields);
  const [tables, setTables] = useState<Record<TableName, Row[]>>(emptyTables);
  const [aiNotes, setAiNotes] = useState<string[]>([]);
  const [filledByAi, setFilledByAi] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<"" | "reading" | "generating">("");
  const [error, setError] = useState("");
  const [sources, setSources] = useState<string[]>([]);
  const [aiKey, setAiKey] = useState("");
  const [aiKeyInput, setAiKeyInput] = useState("");
  const [serverKey, setServerKey] = useState<boolean | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [keyCheck, setKeyCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const [done, setDone] = useState("");
  const drop = useRef<HTMLLabelElement>(null);

  // Saved access key, and values a CRM can pass in the link: ?stream=battery&pack=consent&recycler_name=...
  useEffect(() => {
    setKey(sessionStorage.getItem(KEY_STORE) ?? "");
    setAiKey(localStorage.getItem(AI_KEY_STORE) ?? "");
    const q = new URLSearchParams(window.location.search);
    const s = q.get("stream");
    if (s && s in STREAMS) setStream(s as Stream);
    const p = q.get("pack");
    if (p && p in PACKS) setPack(p as Pack);
    const pre: Record<string, string> = {};
    for (const f of FIELDS) {
      const v = q.get(f.key);
      if (v) pre[f.key] = v;
    }
    if (Object.keys(pre).length) setFields((old) => ({ ...old, ...pre }));
  }, []);

  // Once logged in, ask whether the server already has an Anthropic key.
  useEffect(() => {
    if (!key) return;
    fetch("/api/ai-key", { headers: { authorization: `Bearer ${key}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setServerKey(d ? Boolean(d.serverKey) : null))
      .catch(() => setServerKey(null));
  }, [key]);
  const hasAiKey = Boolean(aiKey) || serverKey === true;

  const available = useMemo(
    () => kindsFor(stream, pack),
    [stream, pack],
  );
  const chosen = kinds.filter((k) => available.includes(k));
  const uploadSize = files.reduce((n, f) => n + f.size, 0);

  function saveKey(e: React.FormEvent) {
    e.preventDefault();
    sessionStorage.setItem(KEY_STORE, keyInput.trim());
    setKey(keyInput.trim());
  }

  function saveAiKey(e: React.FormEvent) {
    e.preventDefault();
    const k = aiKeyInput.trim();
    localStorage.setItem(AI_KEY_STORE, k);
    setAiKey(k);
    setAiKeyInput("");
    setKeyCheck(null);
  }

  function removeAiKey() {
    localStorage.removeItem(AI_KEY_STORE);
    setAiKey("");
    setKeyCheck(null);
  }

  async function testAiKey() {
    setKeyCheck({ ok: true, text: "Checking…" });
    try {
      const res = await call("/api/ai-key", { method: "POST" });
      const d = await res.json();
      setKeyCheck({ ok: true, text: `Works (using the key ${d.using === "browser" ? "saved in this browser" : "set on the server"}).` });
    } catch (e) {
      setKeyCheck({ ok: false, text: e instanceof Error ? e.message : String(e) });
    }
  }

  function addFiles(list: FileList | null) {
    if (!list) return;
    setFiles((old) => [...old, ...Array.from(list)]);
  }

  async function call(path: string, init: RequestInit) {
    const headers: Record<string, string> = { ...((init.headers as Record<string, string>) ?? {}), authorization: `Bearer ${key}` };
    if (aiKey) headers["x-anthropic-key"] = aiKey;
    const res = await fetch(path, { ...init, headers });
    if (res.status === 401) {
      sessionStorage.removeItem(KEY_STORE);
      setKey("");
      throw new Error("Wrong access key. Enter it again.");
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `Request failed (${res.status})`);
    }
    return res;
  }

  async function readDocuments() {
    setError("");
    setDone("");
    if (uploadSize > MAX_UPLOAD) {
      setError("Uploads total more than 4.4 MB. Read them in smaller batches: values from each batch are kept.");
      return;
    }
    setBusy("reading");
    try {
      const form = new FormData();
      form.set("stream", stream);
      form.set("notes", extraNotes);
      files.forEach((f) => form.append("files", f));
      const res = await call("/api/extract", { method: "POST", body: form });
      const data = await res.json();
      // Only fill what the AI found; never wipe what the team already typed.
      const found = new Set<string>();
      setFields((old) => {
        const next = { ...old };
        for (const [k, v] of Object.entries<string>(data.fields ?? {})) {
          if (v && v.trim() && !old[k]?.trim()) {
            next[k] = v.trim();
            found.add(k);
          }
        }
        return next;
      });
      setTables((old) => {
        const next = { ...old };
        for (const name of Object.keys(TABLES) as TableName[]) {
          const rows: Row[] = data.tables?.[name] ?? [];
          if (rows.length) next[name] = [...old[name], ...rows];
        }
        return next;
      });
      setFilledByAi((old) => new Set([...old, ...found]));
      setAiNotes(data.notes ?? []);
      setSources(data.sources ?? []);
      const shots: Screenshot[] = data.screenshots ?? [];
      if (shots.length) setScreenshots((old) => [...old, ...shots.filter((s) => !old.some((o) => o.name === s.name))]);
      setFiles([]);
      setDone(`Filled ${found.size} field${found.size === 1 ? "" : "s"} from the documents. Check them below before generating.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }

  async function generate() {
    setError("");
    setDone("");
    const shotBytes = chosen.includes("transfer-letter") ? screenshots.reduce((n, s) => n + s.data.length, 0) : 0;
    if (shotBytes > 3.8 * 1024 * 1024) {
      setError("The Annexure III screenshots are too large to send together. Remove some below and try again.");
      return;
    }
    setBusy("generating");
    try {
      const res = await call("/api/generate", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ stream, pack, kinds: chosen, fields, tables, screenshots: chosen.includes("transfer-letter") ? screenshots : [] }),
      });
      const blob = await res.blob();
      const cd = res.headers.get("content-disposition") ?? "";
      const name = decodeURIComponent(cd.match(/filename\*=UTF-8''([^;]+)/)?.[1] ?? "documents.zip");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      URL.revokeObjectURL(a.href);
      const blanks = FIELDS.filter((f) => !fields[f.key]?.trim() && USED_IN[f.key]?.some((k) => chosen.includes(k)));
      setDone(
        blanks.length
          ? `Downloaded ${name}. ${blanks.length} field${blanks.length === 1 ? " was" : "s were"} empty and left as blank lines: ${blanks.map((b) => b.label).join(", ")}.`
          : `Downloaded ${name}.`,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy("");
    }
  }

  function startOver() {
    setFields(emptyFields());
    setTables(emptyTables());
    setScreenshots([]);
    setAiNotes([]);
    setSources([]);
    setFilledByAi(new Set());
    setFiles([]);
    setExtraNotes("");
    setError("");
    setDone("");
  }

  if (!key) {
    return (
      <main className="narrow">
        <h1>MEW Document Auto-fill</h1>
        <form onSubmit={saveKey} className="card">
          <label className="field">
            <span>Team access key</span>
            <input type="password" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} autoFocus />
          </label>
          <button className="primary" disabled={!keyInput.trim()}>Continue</button>
        </form>
      </main>
    );
  }

  const groups = [...new Set(FIELDS.map((f) => f.group))];
  const needsTables: TableName[] = [
    ...(chosen.includes("undertaking") ? (["purchases", "sales"] as TableName[]) : []),
    ...(chosen.includes("transfer-letter") ? (["certificates"] as TableName[]) : []),
    ...(chosen.includes("transfer-letter") && stream === "usedoil" && pack === "contract" ? (["transactions"] as TableName[]) : []),
  ];

  return (
    <main>
      <header className="top">
        <h1>MEW Document Auto-fill</h1>
        <div>
          <button className="link" onClick={() => setShowSettings((v) => !v)}>AI settings</button>
          {" · "}
          <button className="link" onClick={startOver}>Start over</button>
        </div>
      </header>

      {showSettings && (
        <section className="card">
          <h2>AI settings</h2>
          <p className="muted">
            Reading documents uses Claude through your Anthropic API key (console.anthropic.com → API Keys). A key saved here stays in
            this browser on this computer only, and is sent with each reading request. If your developer sets ANTHROPIC_API_KEY on the
            server, nobody needs to save one here.
          </p>
          <p>
            Server key: <strong>{serverKey === null ? "unknown" : serverKey ? "set" : "not set"}</strong>
            {" · "}This browser: <strong>{aiKey ? `saved (…${aiKey.slice(-4)})` : "none"}</strong>
          </p>
          <form onSubmit={saveAiKey} className="row">
            <label className="field grow">
              <span>{aiKey ? "Replace the saved key" : "Anthropic API key"}</span>
              <input type="password" autoComplete="off" placeholder="sk-ant-…" value={aiKeyInput} onChange={(e) => setAiKeyInput(e.target.value)} />
            </label>
            <button className="primary" disabled={!aiKeyInput.trim()}>Save</button>
          </form>
          <p>
            <button className="link" onClick={testAiKey} disabled={!hasAiKey}>Test the key</button>
            {aiKey && <>{" · "}<button className="link" onClick={removeAiKey}>Remove the saved key</button></>}
          </p>
          {keyCheck && <p className={keyCheck.ok ? "ok" : "error"}>{keyCheck.text}</p>}
        </section>
      )}

      <section className="card">
        <h2>1. What are you preparing?</h2>
        <div className="row">
          <label className="field">
            <span>Waste stream</span>
            <select value={stream} onChange={(e) => setStream(e.target.value as Stream)}>
              {Object.entries(STREAMS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label className="field grow">
            <span>Document set</span>
            <select value={pack} onChange={(e) => setPack(e.target.value as Pack)}>
              {Object.entries(PACKS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
        </div>
        <div className="checks">
          {available.map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={kinds.includes(k)}
                onChange={(e) => setKinds((old) => (e.target.checked ? [...old, k] : old.filter((x) => x !== k)))}
              />
              {pack === "consent" && k === "consent-letter" ? "Consent Letter (detailed, replaces the contract)" : KINDS[k]}
            </label>
          ))}
        </div>
      </section>

      <section className="card">
        <h2>2. Upload the recycler&apos;s documents</h2>
        <p className="muted">GST certificate, CTO / SPCB authorization, CPCB EPR registration, the purchase order or email, portal transfer screenshots, purchase and sales registers. PDF, images, Excel (.xlsx), or the client&apos;s .zip as it is. Up to 4.4 MB at a time; you can read several batches, and each batch only fills empty fields.</p>
        {!hasAiKey && serverKey !== null && (
          <p className="warn">
            Add the Anthropic API key first: <button className="link" onClick={() => setShowSettings(true)}>open AI settings</button>.
          </p>
        )}
        <label
          ref={drop}
          className="drop"
          onDragOver={(e) => { e.preventDefault(); drop.current?.classList.add("over"); }}
          onDragLeave={() => drop.current?.classList.remove("over")}
          onDrop={(e) => { e.preventDefault(); drop.current?.classList.remove("over"); addFiles(e.dataTransfer.files); }}
        >
          <input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.xlsx,.csv,.txt,.eml,.zip" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          Drop files here or click to choose
        </label>
        {files.length > 0 && (
          <ul className="files">
            {files.map((f, i) => (
              <li key={i}>
                {f.name} <span className="muted">({(f.size / 1024).toFixed(0)} KB)</span>
                <button className="link" onClick={() => setFiles((old) => old.filter((_, j) => j !== i))}>remove</button>
              </li>
            ))}
            <li className={uploadSize > MAX_UPLOAD ? "warn" : "muted"}>Total {(uploadSize / 1024 / 1024).toFixed(1)} MB of 4.4 MB</li>
          </ul>
        )}
        <label className="field">
          <span>Anything else (optional): paste the PO details or email text</span>
          <textarea rows={3} value={extraNotes} onChange={(e) => setExtraNotes(e.target.value)} />
        </label>
        <button className="primary" onClick={readDocuments} disabled={busy !== "" || (files.length === 0 && !extraNotes.trim())}>
          {busy === "reading" ? "Reading documents… (up to a minute)" : "Read documents and fill the form"}
        </button>
        {sources.length > 0 && (
          <ul className="muted">{sources.map((s, i) => <li key={i}>{s}</li>)}</ul>
        )}
        {aiNotes.length > 0 && (
          <div className="notes">
            <strong>Check these:</strong>
            <ul>{aiNotes.map((n, i) => <li key={i}>{n}</li>)}</ul>
          </div>
        )}
      </section>

      <section className="card">
        <h2>3. Check the details</h2>
        <p className="muted">Highlighted fields were filled from the documents. Empty fields print as a blank line to fill by hand.</p>
        {groups.map((g) => (
          <fieldset key={g}>
            <legend>{g}</legend>
            <div className="grid">
              {FIELDS.filter((f) => f.group === g).map((f) => {
                const used = USED_IN[f.key]?.some((k) => chosen.includes(k));
                return (
                  <label key={f.key} className={`field ${used ? "" : "unused"} ${filledByAi.has(f.key) ? "ai" : ""}`} title={f.hint}>
                    <span>{f.label}{!used && " (not in the chosen documents)"}</span>
                    {f.key === "producer_address" || f.key === "recycler_address" ? (
                      <textarea rows={2} value={fields[f.key]} placeholder={f.hint} onChange={(e) => setFields({ ...fields, [f.key]: e.target.value })} />
                    ) : (
                      <input value={fields[f.key]} placeholder={f.hint} onChange={(e) => setFields({ ...fields, [f.key]: e.target.value })} />
                    )}
                  </label>
                );
              })}
            </div>
          </fieldset>
        ))}

        {needsTables.map((name) => {
          const t = TABLES[name];
          const cols = Object.entries(t.columns);
          return (
            <fieldset key={name}>
              <legend>{t.label}</legend>
              <table>
                <thead>
                  <tr><th>#</th>{cols.map(([c, l]) => <th key={c}>{l}</th>)}<th /></tr>
                </thead>
                <tbody>
                  {tables[name].map((row, i) => (
                    <tr key={i}>
                      <td>{i + 1}</td>
                      {cols.map(([c]) => (
                        <td key={c}>
                          <input
                            value={row[c] ?? ""}
                            onChange={(e) => setTables({ ...tables, [name]: tables[name].map((r, j) => (j === i ? { ...r, [c]: e.target.value } : r)) })}
                          />
                        </td>
                      ))}
                      <td><button className="link" onClick={() => setTables({ ...tables, [name]: tables[name].filter((_, j) => j !== i) })}>remove</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button className="link" onClick={() => setTables({ ...tables, [name]: [...tables[name], {}] })}>+ Add row</button>
            </fieldset>
          );
        })}
        {chosen.includes("transfer-letter") && stream === "usedoil" && pack === "contract" && (
          <fieldset>
            <legend>Annexure III screenshots (pasted into the Transfer Letter)</legend>
            {screenshots.length === 0 ? (
              <p className="muted">None yet. Upload the portal transfer screenshots in step 2 and the AI picks them out.</p>
            ) : (
              <ul className="files">
                {screenshots.map((s, i) => (
                  <li key={s.name}>
                    {i + 1}. {s.name.split("/").pop()}{" "}
                    <button className="link" onClick={() => setScreenshots(screenshots.filter((x) => x.name !== s.name))}>remove</button>
                  </li>
                ))}
              </ul>
            )}
          </fieldset>
        )}
      </section>

      <section className="card sticky">
        <button className="primary" onClick={generate} disabled={busy !== "" || chosen.length === 0}>
          {busy === "generating" ? "Generating…" : `Generate ${chosen.length} document${chosen.length === 1 ? "" : "s"} (.docx in a .zip)`}
        </button>
        {error && <p className="error">{error}</p>}
        {done && <p className="ok">{done}</p>}
      </section>
    </main>
  );
}
