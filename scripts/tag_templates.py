"""Turn the blank lines (____ / ……) in MEW's agreement templates into
docxtemplater tags like {recycler_name}, and table placeholder rows into loops.

usage: python -I tag_templates.py <src Agreements_MEW dir> <out templates dir>
Prints any blanks that no rule matched so they can be reviewed.
"""
import os, re, sys, json, copy
from docx import Document
from docx.oxml.ns import qn


STREAMS = {"battery": "battery", "e waste": "ewaste", "plastic": "plastic", "tyre": "tyre", "used oil": "usedoil"}
PACKS = {"agreement": "contract", "Consent if no agrement": "consent"}

# a blank: underscores or dot/ellipsis leaders, possibly several separated by spaces
# possessive quantifiers: a plain nested version backtracks exponentially on long ____ runs
B = r"(?:_{2,}+|[…\.]{3,}+)(?:\s*+(?:_{2,}+|[…\.]{3,}+))*+"
P = r"\(\s*Name of the [Pp]roducer\s*\)"

RULES = [
    # producer
    (rf"To,\s*The Authorized Representative,\s*{P}\s*\[Registered Address\]",
     "To,\nThe Authorized Representative,\n{producer_name}\n{producer_address}"),
    # used oil: "To," is its own paragraph, so the rule above doesn't match
    (rf"(The Authorized Representative,)\s*{P}\s*\[Registered Address\]",
     r"\1 {producer_name}, {producer_address}"),
    (rf"(?:{B})?\s*{P}", "{producer_name}"),
    # recycler identity
    (r"We,\s*\[Recycler Name\]", "We, {recycler_name}"),
    (rf"{B}\s*[\(\[]\s*Recycler(?:’s|'s)?(?: Name)?\s*[\)\]]", "{recycler_name}"),
    (rf"{B}\s*Recycler Name", "{recycler_name}"),
    (rf"For\s*{B}\s*\(Recycler Name\)", "For {recycler_name}"),
    (rf"{B},\s*\(\s*Recycler\s*\)", "{recycler_name},"),
    (rf"{B},\s*\(\"Recycler\"\)", "{recycler_name} (\"Recycler\")"),
    (rf"{B}\s*\(Registered address\)", "{recycler_address}"),
    (rf"{B}\s*\[Recycler Address\]", "{recycler_address}"),
    (rf"{B}\s*\(Authorised Person Name\)", "{signatory_name}"),
    (rf"GSTIN {B}", "GSTIN {recycler_gstin}"),
    (rf"GST No\. {B}\s*\[GST Number\]", "GST No. {recycler_gstin}"),
    (rf"{B}\s*\[GST Number\]", "{recycler_gstin}"),
    (rf"GST No\. {B}", "GST No. {recycler_gstin}"),
    (rf"{B}\s*\[CTO Number\]", "{cto_no}"),
    (rf"\(CTO\) No\. {B}", "(CTO) No. {cto_no}"),
    # authorization / registration
    (rf"authorization number {B}\s*/\s*{B}\s*\(recycler unit place\)\s*Dt:\s*{B}",
     "authorization number {authorization_no} / {unit_place} Dt: {authorization_date}"),
    (rf"Authorization No\. {B}\s*for\s*{B}\s*\(recycler unit place\)\s*dated\s*{B}",
     "Authorization No. {authorization_no} for {unit_place} dated {authorization_date}"),
    (rf"authorization number {B},\s*registered at {B}\s*Dt:\s*{B}\s*–\s*{B}",
     "authorization number {authorization_no}, registered at {unit_place} Dt: {authorization_date} – {authorization_valid_till}"),
    (rf"Registration No\.\s*{B}\s*Dt:\s*{B}\s*Valid for a period of\s*{B}(?:\s*years?)?",
     "Registration No. {registration_no} Dt: {registration_date} Valid for a period of {validity_years} years"),
    (rf"Registration No\.\s*{B}\s*dated\s*{B},?\s*valid for\s*{B}(?:\s*years?)?",
     "Registration No. {registration_no} dated {registration_date}, valid for {validity_years} years"),
    (rf"Registration No\.\s*{B}\.?\s*Valid for a period of\s*{B}(?:\s*years?)?",
     "Registration No. {registration_no}. Valid for a period of {validity_years} years"),
    # capacity / credits / quantities
    (rf"(capacity is|consent is)\s*{B}(?:\s*MT)?", r"\1 {capacity_mt} MT"),
    (rf"(as on date\)? are)\s*{B}(?:\s*MT)?", r"\1 {available_credits_mt} MT"),
    (rf"(Transfer of|transfer of|transfer|transferred|Consent to Transfer)\s*{B}\s*MT(?:\s*{B})?",
     r"\1 {quantity_mt} MT"),
    (rf"(allocation and transfer of)\s*{B}\s*(?=[A-Z])", r"\1 {quantity_mt} MT "),
    (rf"(Consent to Transfer)\s*{B}\s*(?=[A-Z])", r"\1 {quantity_mt} MT "),
    # contract date
    (rf"entered into on {B}th day of {B}\s*2026", "entered into on {contract_day} day of {contract_month} 2026"),
    # letter date
    (rf"(Dated|Date)\s*:\s*{B}", r"\1: {letter_date}"),
    (r"^(Dated|Date)\s*:\s*$", r"\1: {letter_date}"),
    # signatory blocks
    (rf"Name:\s*{B}", "Name: {signatory_name}"),
    (rf"(Designation|Title):\s*{B}", r"\1: {signatory_designation}"),
    (rf"(Contact No\.|Phone):\s*{B}", r"\1: {signatory_phone}"),
    (rf"(Email\s*I’d|Email\s*I'd|Email):\s*{B}", r"\1: {signatory_email}"),
    (rf"Address:\s*{B}", "Address: {recycler_address}"),
    (rf"Attention:\s*{B}", "Attention: {signatory_name}"),
]
RULES += [
    # rules above eat the space before a label: "to (Name of the Producer)" -> "to{producer_name}"
    (r"(?<=[A-Za-z,])\{(producer_name|recycler_name)\}", r" {\1}"),
]
RULES = [(re.compile(p, re.M), r) for p, r in RULES if r is not None]
LEFT = re.compile(B)


def para_replace(p, rx, repl):
    """Regex-replace across the runs of a python-docx paragraph, keeping the
    formatting of the run where each match starts."""
    changed = False
    for _ in range(40):
        runs = p.runs
        texts = [r.text for r in runs]
        full = "".join(texts)
        if _ and full == prev:
            print("STUCK", rx.pattern[:60], "|", full[:120], flush=True)
            return changed
        prev = full
        m = rx.search(full)
        if not m:
            return changed
        new = m.expand(repl)
        if new == m.group(0):
            return changed
        s, e = m.span()
        pos = 0
        first = None
        for i, r in enumerate(runs):
            a, b = pos, pos + len(texts[i])
            pos = b
            if b <= s or a >= e:
                continue
            if first is None:
                first = i
                r.text = texts[i][: max(0, s - a)] + new + (texts[i][e - a:] if e <= b else "")
            else:
                r.text = texts[i][e - a:] if e < b else ""
        if first is None:  # empty paragraph edge case
            return changed
        changed = True


def accept_tracked_changes(doc):
    """Accept all tracked changes: keep insertions, drop deletions and change records."""
    parts = [doc.part] + [rel.target_part for rel in doc.part.rels.values()
                          if "header" in rel.reltype or "footer" in rel.reltype]
    n = 0
    for part in parts:
        root = part.element
        for tag in ("w:del", "w:moveFrom"):
            for el in list(root.iter(qn(tag))):
                el.getparent().remove(el); n += 1
        for tag in ("w:ins", "w:moveTo"):
            for el in list(root.iter(qn(tag))):
                parent = el.getparent()
                idx = parent.index(el)
                for child in list(el):
                    parent.insert(idx, child); idx += 1
                parent.remove(el); n += 1
        for tag in ("w:rPrChange", "w:pPrChange", "w:sectPrChange", "w:tblPrChange",
                    "w:trPrChange", "w:tcPrChange", "w:numberingChange",
                    "w:moveFromRangeStart", "w:moveFromRangeEnd", "w:moveToRangeStart", "w:moveToRangeEnd"):
            for el in list(root.iter(qn(tag))):
                el.getparent().remove(el); n += 1
        # a deleted paragraph mark: <w:rPr><w:del/></w:rPr> inside pPr was removed above
    return n


def iter_paragraphs(doc):
    def walk(container):
        for p in container.paragraphs:
            yield p
        for t in container.tables:
            for row in t.rows:
                for cell in row.cells:
                    yield from walk(cell)
    yield from walk(doc)
    for s in doc.sections:
        for hf in (s.header, s.footer):
            yield from walk(hf)


def cell_text(tc):
    return "".join(t.text or "" for t in tc.iter(qn("w:t"))).strip()


def slug(s):
    s = s.lower().replace("no.", "no").replace("s no", "sno").replace("s. no", "sno")
    s = re.sub(r"\(.*?\)", "", s)
    s = re.sub(r"[^a-z0-9]+", "_", s).strip("_")
    return s or "col"


def loop_tables(doc, log):
    """Header row + numbered placeholder rows ('1','2') -> one docxtemplater loop row."""
    for t in doc.tables:
        rows = t._tbl.findall(qn("w:tr"))
        if len(rows) < 2:
            continue
        headers = [cell_text(tc) for tc in rows[0].findall(qn("w:tc"))]
        h = " ".join(headers).lower()
        if "procurement" in h:
            name = "purchases"
        elif "fy of sales" in h or "date of sales" in h:
            name = "sales"
        elif "certificate number" in h:
            name = "certificates"
        else:
            continue
        cols = [slug(x) for x in headers]
        data_rows = rows[1:]
        tpl = data_rows[0]
        for extra in data_rows[1:]:
            t._tbl.remove(extra)
        tcs = tpl.findall(qn("w:tc"))
        for ci, tc in enumerate(tcs):
            ps = tc.findall(qn("w:p"))
            for p in ps[1:]:
                tc.remove(p)
            p = ps[0]
            for r in p.findall(qn("w:r")):
                p.remove(r)
            r = p.makeelement(qn("w:r"), {})
            tt = r.makeelement(qn("w:t"), {})
            col = cols[ci] if ci < len(cols) else f"col{ci}"
            text = "{" + col + "}"
            if ci == 0:
                text = "{#" + name + "}" + text
            if ci == len(tcs) - 1:
                text = text + "{/" + name + "}"
            tt.text = text
            r.append(tt)
            p.append(r)
        log.setdefault("tables", {}).setdefault(name, cols)


def main(SRC, OUT):
    report = {}
    manifest = []
    for root, _, files in os.walk(SRC):
        for f in sorted(files):
            if not f.endswith(".docx"):
                continue
            rel = os.path.relpath(root, SRC).replace("\\", "/").split("/")
            stream, pack = STREAMS[rel[0]], PACKS[rel[1]]
            doc = Document(os.path.join(root, f))
            log = {}
            tracked = accept_tracked_changes(doc)
            if tracked:
                print(f"accepted {tracked} tracked-change marks in {rel[0]}/{rel[1]}/{f}")
            for p in iter_paragraphs(doc):
                for rx, repl in RULES:
                    para_replace(p, rx, repl)
            loop_tables(doc, log)
            fields, left = set(), []
            for p in iter_paragraphs(doc):
                fields.update(re.findall(r"\{([a-z_]+)\}", p.text))
                for m in LEFT.finditer(p.text):
                    left.append(p.text[max(0, m.start() - 50): m.end() + 30])
            low = f.lower()
            if "contract" in low and "consent" not in low or "credit transfer document" in low:
                kind = "contract"
            elif "consent" in low:
                kind = "consent-letter"
            elif "undertaking" in low:
                kind = "undertaking"
            elif "transfer letter" in low:
                kind = "transfer-letter"
            else:
                raise SystemExit("unknown kind: " + f)
            name = f"{stream}-{pack}-{kind}.docx"
            os.makedirs(OUT, exist_ok=True)
            doc.save(os.path.join(OUT, name))
            key = name
            manifest.append({"stream": stream, "pack": pack, "kind": kind, "file": name, "original": f,
                             "fields": sorted(fields), "tables": log.get("tables", {})})
            report[key] = left
    with open(os.path.join(OUT, "manifest.json"), "w", encoding="utf8") as fh:
        json.dump(manifest, fh, indent=1, ensure_ascii=False)
    for k, v in report.items():
        if v:
            print("##", k)
            for x in v:
                print("   ", repr(x))
    print("docs:", len(manifest))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
