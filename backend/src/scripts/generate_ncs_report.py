#!/usr/bin/env python3
"""
NCS Report Generator (DOCX from SAMPLE.docx + XLSX) aligned with ncs-report-toolkit (theme.py & report.py).
Reads JSON payload from stdin or argv[1] and writes .docx or .xlsx to argv[2].
"""
from __future__ import annotations

import copy
import json
import re
import sys
from pathlib import Path

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.shared import Pt, RGBColor
from docx.table import Table
from docx.text.paragraph import Paragraph

import openpyxl
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

# Exact theme.py constants
NAVY = "FF1F3864"
NAVY_2 = "FF2E5496"
BANNER = "FFD9E2F3"
YELLOW = "FFFFF2CC"
BAND = "FFF7F9FC"
WHITE = "FFFFFFFF"
BLACK = "FF000000"

SEV_INT = {4: "Nghiêm trọng", 3: "Cao", 2: "Trung bình", 1: "Thấp", 0: "Thông tin"}
SEV_FILL = {
    "Nghiêm trọng": "FFC00000",
    "Cao": "FFE26A0A",
    "Trung bình": "FFFFC000",
    "Thấp": "FF70AD47",
    "Thông tin": "FF4472C4",
}
SEV_FONT = {
    "Nghiêm trọng": WHITE,
    "Cao": WHITE,
    "Trung bình": BLACK,
    "Thấp": WHITE,
    "Thông tin": WHITE,
}
SEV_DOCX = {
    "Nghiêm trọng": ("C00000", "FFFFFF", True),
    "Cao": ("E26B0A", "FFFFFF", True),
    "Trung bình": ("FFC000", "000000", True),
    "Thấp": ("70AD47", "FFFFFF", True),
    "Thông tin": (None, None, None),
}
PRIO_LABEL = {
    "Nghiêm trọng": "P1 – Khẩn cấp",
    "Cao": "P2 – Cao",
    "Trung bình": "P3 – Trung bình",
    "Thấp": "P4 – Thấp",
    "Thông tin": "Theo dõi",
}
PRIO_CODE = {
    "Nghiêm trọng": "P1",
    "Cao": "P2",
    "Trung bình": "P3",
    "Thấp": "P4",
    "Thông tin": "Theo dõi",
}
PRIO_FONT_COLOR = {"P1": "C00000", "P2": "E26A0A", "P3": "BF8F00", "P4": "548235"}

RESULT_VI = {
    "FAILED": "Không đạt",
    "PASSED": "Đạt",
    "CAUTION": "Cảnh báo",
    "WARNING": "Cần kiểm tra thủ công",
    "ERROR": "Lỗi thực thi",
    "N/A": "Không áp dụng",
    "UNASSESSED": "Chưa đánh giá",
}
RESULT_FILL_XLSX = {
    "FAILED": ("FFFFC7CE", "FF9C0006"),
    "CAUTION": ("FFFFE699", "FF833C00"),
    "WARNING": ("FFFFEB9C", "FF9C6500"),
    "ERROR": ("FFF8CBAD", "FF833C00"),
    "PASSED": ("FFC6EFCE", "FF006100"),
    "N/A": ("FFF2F2F2", "FF595959"),
    "UNASSESSED": ("FFF2F2F2", "FF595959"),
}
RESULT_DOCX = {
    "PASSED": ("E2EFDA", "375623", True),
    "FAILED": ("FBE2D5", "C00000", True),
    "CAUTION": ("FFE699", "833C00", True),
    "WARNING": ("FFF2CC", "9C6500", True),
    "ERROR": ("F8CBAD", "833C00", True),
    "N/A": ("F2F2F2", "595959", True),
    "UNASSESSED": ("F2F2F2", "595959", True),
}

MISSING_MARK = "[Cần điền"


def need(label: str) -> str:
    return f"[Cần điền {label}]"


def _p_text(el) -> str:
    return "".join(t.text or "" for t in el.iter(qn("w:t")))


def _clear_cell(cell):
    for p in cell.paragraphs[1:]:
        p._p.getparent().remove(p._p)
    p = cell.paragraphs[0]
    for ch in list(p._p):
        if ch.tag != qn("w:pPr"):
            p._p.remove(ch)
    return p


def _proto_rpr(cell):
    for p in cell.paragraphs:
        for r in p.runs:
            rpr = r._r.find(qn("w:rPr"))
            if rpr is not None:
                return copy.deepcopy(rpr)
    return None


def _highlight_run(run):
    el = run._r if hasattr(run, "_r") else run
    rpr = el.find(qn("w:rPr"))
    if rpr is None:
        rpr = OxmlElement("w:rPr")
        el.insert(0, rpr)
    for old in rpr.findall(qn("w:highlight")):
        rpr.remove(old)
    hl = OxmlElement("w:highlight")
    hl.set(qn("w:val"), "yellow")
    rpr.append(hl)


def _apply_highlight(cell):
    for p in cell.paragraphs:
        for r in p.runs:
            _highlight_run(r)


def shade_cell(cell, fill: str | None):
    tcPr = cell._tc.get_or_add_tcPr()
    for old in tcPr.findall(qn("w:shd")):
        tcPr.remove(old)
    if not fill:
        return
    el = OxmlElement("w:shd")
    el.set(qn("w:val"), "clear")
    el.set(qn("w:color"), "auto")
    el.set(qn("w:fill"), fill.replace("#", "").upper())
    tcPr.append(el)


def set_cell(cell, text, bold=None, align=None, color=None, keep_fmt=True, highlight=False):
    proto = _proto_rpr(cell) if keep_fmt else None
    if proto is not None:
        for hl in proto.findall(qn("w:highlight")):
            proto.remove(hl)
    p = _clear_cell(cell)
    if align:
        p.alignment = align
    lines = str(text if text is not None else "").split("\n")
    for n, line in enumerate(lines):
        if n:
            p.add_run().add_break()
        p.add_run(line)
    for r in p.runs:
        if proto is not None:
            old_rpr = r._r.find(qn("w:rPr"))
            if old_rpr is not None:
                r._r.remove(old_rpr)
            r._r.insert(0, copy.deepcopy(proto))
        r.font.name = "Times New Roman"
        if bold is not None:
            r.font.bold = bold
        if color:
            r.font.color.rgb = RGBColor.from_string(color)
    if highlight or MISSING_MARK in str(text or ""):
        _apply_highlight(cell)


def style_cell(cell, mapping, key):
    fill, color, bold = mapping.get(key, (None, None, None))
    shade_cell(cell, fill)
    for p in cell.paragraphs:
        for r in p.runs:
            if bold is not None:
                r.font.bold = bold
            if color:
                r.font.color.rgb = RGBColor.from_string(color)


def _table_header(tbl: Table) -> str:
    try:
        return " | ".join((c.text or "").strip() for c in tbl.rows[0].cells)
    except Exception:
        return ""


def find_tables(doc, *needles):
    out = []
    for ch in doc.element.body:
        if ch.tag.split("}")[-1] != "tbl":
            continue
        t = Table(ch, doc)
        hdr = _table_header(t)
        if all(n.lower() in hdr.lower() for n in needles):
            out.append(t)
    return out


def ensure_rows(tbl: Table, n: int, keep: int = 1, template_idx: int = -1):
    if len(tbl.rows) <= keep:
        return []
    src = copy.deepcopy(tbl.rows[min(template_idx, len(tbl.rows) - 1)]._tr)
    while len(tbl.rows) > keep:
        tbl._tbl.remove(tbl.rows[-1]._tr)
    rows = []
    for _ in range(max(0, n)):
        tbl._tbl.append(copy.deepcopy(src))
        rows.append(tbl.rows[-1])
    return rows


def delete_element(el):
    parent = el.getparent()
    if parent is not None:
        parent.remove(el)


def clone_block(elements, after=None):
    anchor = after if after is not None else elements[-1]
    parent = anchor.getparent()
    idx = list(parent).index(anchor)
    new_els = []
    for e in elements:
        new = copy.deepcopy(e)
        idx += 1
        parent.insert(idx, new)
        new_els.append(new)
    return new_els


def clear_highlights(doc):
    for hl in list(doc.element.body.iter(qn("w:highlight"))):
        hl.getparent().remove(hl)
    for sec in doc.sections:
        for part in (sec.header, sec.footer):
            for hl in list(part._element.iter(qn("w:highlight"))):
                hl.getparent().remove(hl)


def replace_tokens_everywhere(doc, mapping: dict[str, str]):
    clear_highlights(doc)
    pat = re.compile("|".join(re.escape(k) for k in sorted(mapping, key=len, reverse=True)))
    for container in [doc.element.body] + [s.header._element for s in doc.sections] + [s.footer._element for s in doc.sections]:
        for t in container.iter(qn("w:t")):
            if t.text and pat.search(t.text):
                t.text = pat.sub(lambda m: mapping[m.group(0)], t.text)
            if t.text and MISSING_MARK in t.text:
                r = t.getparent()
                if r is not None and r.tag == qn("w:r"):
                    _highlight_run(r)


def _set_multi_para(para: Paragraph, text: str, highlight: bool = False):
    lines = [ln.strip() for ln in str(text or "").split("\n") if ln.strip()] or [""]
    proto = None
    for r in para.runs:
        rpr = r._r.find(qn("w:rPr"))
        if rpr is not None:
            proto = copy.deepcopy(rpr)
            break
    for ch in list(para._p):
        if ch.tag != qn("w:pPr"):
            para._p.remove(ch)
    for i, ln in enumerate(lines):
        if i:
            para.add_run().add_break()
        r = para.add_run(ln)
        if proto is not None:
            r._r.insert(0, copy.deepcopy(proto))
        r.font.name = "Times New Roman"
        if highlight or MISSING_MARK in ln:
            _highlight_run(r)


def generate_docx(data: dict, sample_path: Path, out_path: Path):
    doc = Document(str(sample_path))
    proj = data["project"]
    hosts = data.get("hosts", [])
    va_groups = data.get("va_groups", [])
    audit_results = data.get("audit_results", [])
    summary = data.get("audit_summary", {})
    cols = data.get("columns", [])

    # 1. Global placeholder replacement on cover, headers, footers
    customer = proj.get("customer_name") or need("Khách hàng")
    token_map = {
        "[Tên Khách hàng]": customer,
        "[Tên khách hàng]": customer,
        "[Khách hàng]": customer,
        "[Mã dự án]": proj.get("code") or need("Mã dự án"),
        "[Tên dự án]": proj.get("name") or need("Tên dự án"),
        "[Tóm tắt điều hành]": proj.get("executive_summary_vi") or need("Tóm tắt hiện trạng"),
    }
    replace_tokens_everywhere(doc, token_map)

    # 2. Document Metadata Table (T0)
    t0_list = find_tables(doc, "Tên tài liệu")
    if t0_list:
        t0 = t0_list[0]
        meta_map = {
            "Khách hàng / đơn vị sử dụng": proj.get("customer_name") or need("Khách hàng"),
            "Đối tượng đánh giá": f"{len(hosts)} máy chủ trong phạm vi dự án {proj.get('code', '')}",
            "Thời gian đánh giá thực tế": proj.get("created_at", "")[:10] or need("Thời gian đánh giá"),
            "Nhân sự thực hiện": proj.get("auditor_name") or need("Nhân sự thực hiện"),
            "Căn cứ thực hiện": proj.get("name") or need("Căn cứ thực hiện"),
        }
        for row in t0.rows:
            if len(row.cells) >= 2:
                k = (row.cells[0].text or "").strip()
                if k in meta_map:
                    val = meta_map[k]
                    set_cell(row.cells[1], val, highlight=(MISSING_MARK in val))

    # 3. Scope / Assets Table (Hostname | IP | Vai trò)
    for t in find_tables(doc, "Hostname", "IP", "Vai trò")[:1]:
        rows = ensure_rows(t, max(1, len(hosts)), keep=1, template_idx=1)
        if not hosts and rows:
            set_cell(rows[0].cells[0], "—", align=WD_ALIGN_PARAGRAPH.CENTER)
            set_cell(rows[0].cells[1], need("Hostname"), highlight=True)
            set_cell(rows[0].cells[2], need("IP"), highlight=True)
            set_cell(rows[0].cells[3], need("Vai trò thiết bị"), highlight=True)
        else:
            for i, (row, h) in enumerate(zip(rows, hosts), 1):
                set_cell(row.cells[0], i, align=WD_ALIGN_PARAGRAPH.CENTER)
                set_cell(row.cells[1], h.get("hostname") or need("Hostname"))
                set_cell(row.cells[2], h.get("ip") or need("IP"), align=WD_ALIGN_PARAGRAPH.CENTER)
                role = h.get("os_raw") or h.get("network_zone") or ""
                set_cell(row.cells[3], role or need("Vai trò thiết bị"), highlight=(not role))

    # 4. Executive Summary Summary Table (Phạm vi tổng hợp)
    counts = summary.get("counts", {})
    tot_crit = sum(int(g.get("count_crit") or 0) for g in va_groups)
    tot_high = sum(int(g.get("count_high") or 0) for g in va_groups)
    tot_med = sum(int(g.get("count_med") or 0) for g in va_groups)
    tot_low = sum(int(g.get("count_low") or 0) for g in va_groups)
    n_pass = int(counts.get("PASSED", 0))
    n_fail = int(counts.get("FAILED", 0)) + int(counts.get("ERROR", 0))

    for t in find_tables(doc, "Phạm vi tổng hợp"):
        if len(t.rows) >= 3:
            row = t.rows[2]
            vals = [f"Toàn bộ {len(hosts)} thiết bị/máy chủ", tot_crit, tot_high, tot_med, n_pass, n_fail]
            for c_idx, v in enumerate(vals):
                if c_idx < len(row.cells):
                    set_cell(row.cells[c_idx], v, align=WD_ALIGN_PARAGRAPH.CENTER if c_idx else None)

    # Insert Executive Summary text if paragraph exists under §2 or before §3
    exec_text = proj.get("executive_summary_vi") or ""
    if exec_text:
        for p in doc.paragraphs:
            if "tóm tắt" in (p.text or "").lower() and "[" in (p.text or ""):
                _set_multi_para(p, exec_text)

    # 5. Per-Host Summary Table (Thiết bị / Máy chủ)
    for t in find_tables(doc, "Thiết bị / Máy chủ"):
        if len(t.rows) >= 3:
            rows = ensure_rows(t, len(hosts), keep=2, template_idx=2)
            for i, (row, h) in enumerate(zip(rows, hosts), 1):
                hip = h.get("ip") or ""
                hname = h.get("hostname") or ""
                h_audits = [a for a in audit_results if a.get("ip") == hip or a.get("hostname") == hname]
                hp = sum(1 for a in h_audits if a.get("status") == "PASSED")
                hf = sum(1 for a in h_audits if a.get("status") in ("FAILED", "ERROR"))
                vals = [i, f"{hname} / {hip}", tot_crit if i == 1 else 0, tot_high if i == 1 else 0, tot_med if i == 1 else 0, hp, hf]
                for c_idx, v in enumerate(vals):
                    if c_idx < len(row.cells):
                        set_cell(row.cells[c_idx], v, align=WD_ALIGN_PARAGRAPH.CENTER if c_idx != 1 else None)

    # 6. VA Overview Table (T8: Nghiêm trọng | Cao | Trung bình)
    for t in find_tables(doc, "Nghiêm trọng", "Cao", "Trung bình"):
        if len(t.rows) >= 2 and len(t.columns) == 4:
            row = t.rows[1]
            for idx, v in enumerate((tot_crit, tot_high, tot_med), 1):
                set_cell(row.cells[idx], v, bold=(idx == 1 and v > 0), align=WD_ALIGN_PARAGRAPH.CENTER,
                         color=("C00000" if idx == 1 and v > 0 else None))

    # 7. VA Groups List Table (Mã | Lỗ hổng | Mức độ | CVSS | Đối tượng ảnh hưởng)
    for t in find_tables(doc, "Mã", "Lỗ hổng", "Mức độ"):
        rows = ensure_rows(t, len(va_groups), keep=1, template_idx=1)
        for idx, (row, g) in enumerate(zip(rows, va_groups), 1):
            code = f"MC-{idx:02d}"
            lvl = SEV_INT.get(int(g.get("max_severity") or 0), "Thông tin")
            set_cell(row.cells[0], code, align=WD_ALIGN_PARAGRAPH.CENTER)
            set_cell(row.cells[1], g.get("title_vi") or g.get("product") or "")
            set_cell(row.cells[2], lvl, bold=True, align=WD_ALIGN_PARAGRAPH.CENTER)
            style_cell(row.cells[2], SEV_DOCX, lvl)
            if len(row.cells) > 3:
                set_cell(row.cells[3], f"{float(g.get('max_cvss') or 0):.1f}", align=WD_ALIGN_PARAGRAPH.CENTER)
            if len(row.cells) > 4:
                set_cell(row.cells[4], g.get("hosts_summary") or f"{len(hosts)} máy chủ")

    # 8. Finding Cards (§4.3 MC-01..MC-N) cloned from SAMPLE.docx proto block
    children = list(doc.element.body)
    start_idx = None
    for i, ch in enumerate(children):
        if ch.tag.split("}")[-1] == "p":
            txt = _p_text(ch).strip()
            if txt.startswith("MC-01.") or txt.startswith("4.3.1."):
                start_idx = i
                break
    if start_idx is not None:
        proto = children[start_idx:start_idx + 9]
        end_idx = None
        for i in range(start_idx + 9, len(children)):
            if children[i].tag.split("}")[-1] == "p" and _p_text(children[i]).strip().startswith("5. CHI TIẾT"):
                end_idx = i
                break
        if end_idx is not None:
            for ch in children[start_idx + 9:end_idx]:
                delete_element(ch)

        if va_groups and len(proto) >= 9:
            cards = [proto]
            cursor = proto[-1]
            for _ in va_groups[1:]:
                new_els = clone_block(proto, after=cursor)
                cards.append(new_els)
                cursor = new_els[-1]
            for idx, (els, g) in enumerate(zip(cards, va_groups), 1):
                code = f"MC-{idx:02d}"
                lvl = SEV_INT.get(int(g.get("max_severity") or 0), "Thông tin")
                p_title = Paragraph(els[0], doc)
                for r in list(p_title.runs):
                    r._r.getparent().remove(r._r)
                run = p_title.add_run(f"{code}. {g.get('title_vi') or g.get('product')}")
                run.font.name = "Times New Roman"
                run.font.bold = True

                tbl = Table(els[1], doc)
                if len(tbl.rows) >= 2:
                    set_cell(tbl.rows[0].cells[1], lvl, bold=True)
                    style_cell(tbl.rows[0].cells[1], SEV_DOCX, lvl)
                    if len(tbl.rows[0].cells) > 3:
                        set_cell(tbl.rows[0].cells[3], f"{float(g.get('max_cvss') or 0):.1f}", bold=True)
                    set_cell(tbl.rows[1].cells[1], g.get("hosts_summary") or ", ".join(h.get("ip", "") for h in hosts[:4]))
                    if len(tbl.rows[1].cells) > 3:
                        prio_lbl = PRIO_LABEL.get(lvl, "Theo dõi")
                        p_code = PRIO_CODE.get(lvl, "P4")
                        set_cell(tbl.rows[1].cells[3], prio_lbl, bold=True, color=PRIO_FONT_COLOR.get(p_code))
                    if len(tbl.rows) > 2:
                        set_cell(tbl.rows[2].cells[1], g.get("cves") or "—")
                    if len(tbl.rows) > 4:
                        set_cell(tbl.rows[4].cells[1], need("Khả năng khai thác"), highlight=True)

                desc = (g.get("description_vi") or "").strip() or f"{g.get('product')} ({g.get('action_type')})"
                impact = (g.get("impact_vi") or "").strip() or need("Ảnh hưởng")
                sol = (g.get("solution_vi") or "").strip() or need("Khuyến nghị khắc phục")
                _set_multi_para(Paragraph(els[4], doc), desc, highlight=(MISSING_MARK in desc))
                _set_multi_para(Paragraph(els[6], doc), impact, highlight=(MISSING_MARK in impact))
                _set_multi_para(Paragraph(els[8], doc), sol, highlight=(MISSING_MARK in sol))

    # 9. Audit Host Overview (STT | Hostname | IP | Hệ điều hành | Tỉ lệ Đạt)
    for t in find_tables(doc, "Hostname", "IP", "Tỉ lệ Đạt"):
        rows = ensure_rows(t, max(1, len(hosts)), keep=1, template_idx=1)
        for i, (row, h) in enumerate(zip(rows, hosts), 1):
            hip = h.get("ip") or ""
            hname = h.get("hostname") or ""
            h_audits = [a for a in audit_results if a.get("ip") == hip or a.get("hostname") == hname]
            hp = sum(1 for a in h_audits if a.get("status") == "PASSED")
            hna = sum(1 for a in h_audits if a.get("status") == "N/A")
            denom = max(0, len(h_audits) - hna)
            rate = f"{(hp / denom * 100):.2f}%" if denom > 0 else "0.00%"
            set_cell(row.cells[0], i, align=WD_ALIGN_PARAGRAPH.CENTER)
            set_cell(row.cells[1], hname)
            set_cell(row.cells[2], hip, align=WD_ALIGN_PARAGRAPH.CENTER)
            set_cell(row.cells[3], h.get("os_raw") or h.get("os_family") or "")
            if len(row.cells) > 4:
                set_cell(row.cells[4], rate, bold=True, align=WD_ALIGN_PARAGRAPH.CENTER)

    # 10. Remediation Roadmap (Ưu tiên | Mã | Nội dung | Máy chủ | Trạng thái)
    for t in find_tables(doc, "Ưu tiên", "Mã", "Nội dung"):
        rows = ensure_rows(t, len(va_groups), keep=1, template_idx=1)
        for idx, (row, g) in enumerate(zip(rows, va_groups), 1):
            lvl = SEV_INT.get(int(g.get("max_severity") or 0), "Thông tin")
            p_code = PRIO_CODE.get(lvl, "P4")
            set_cell(row.cells[0], p_code, bold=True, align=WD_ALIGN_PARAGRAPH.CENTER, color=PRIO_FONT_COLOR.get(p_code))
            set_cell(row.cells[1], f"MC-{idx:02d}", align=WD_ALIGN_PARAGRAPH.CENTER)
            set_cell(row.cells[2], g.get("title_vi") or g.get("product"))
            if len(row.cells) > 3:
                set_cell(row.cells[3], g.get("hosts_summary") or f"{len(hosts)} máy chủ")
            if len(row.cells) > 4:
                set_cell(row.cells[4], "☐ Chưa làm", color="7F7F7F")

    # 11. Appendix Audit Table honoring user column_config (including custom_ columns) + Reverse Sync compatibility
    enabled_cols = [c for c in cols if c.get("enabled", True) is not False]
    if not enabled_cols:
        enabled_cols = [
            {"key": "host", "label": "Thiết bị"},
            {"key": "stt", "label": "STT / Mã CIS"},
            {"key": "title", "label": "Tiêu chí kiểm tra"},
            {"key": "status", "label": "Trạng thái"},
            {"key": "actual_value", "label": "Giá trị thực tế"},
            {"key": "note", "label": "Ghi chú / Nhận xét"},
        ]

    # Insert clean dynamic Appendix Audit table at the end of the document for exact column customization & Reverse Sync
    h_p = doc.add_paragraph()
    h_run = h_p.add_run(
        f"PHỤ LỤC CHI TIẾT KẾT QUẢ KIỂM TRA AUDIT — Tỉ lệ Đạt: {summary.get('pass_rate', 0)}% "
        f"(Đạt: {n_pass} / Áp dụng: {summary.get('denominator', 0)})"
    )
    h_run.font.name = "Times New Roman"
    h_run.font.size = Pt(13)
    h_run.font.bold = True
    h_run.font.color.rgb = RGBColor.from_string("1F3864")

    if exec_text:
        ep = doc.add_paragraph()
        er = ep.add_run(f"Tóm tắt điều hành: {exec_text}")
        er.font.name = "Times New Roman"
        er.font.size = Pt(11)

    tbl = doc.add_table(rows=1, cols=len(enabled_cols))
    tbl.style = "Table Grid"
    for c_idx, col in enumerate(enabled_cols):
        cell = tbl.rows[0].cells[c_idx]
        shade_cell(cell, "1F3864")
        set_cell(cell, col.get("label", col.get("key", "")), bold=True, color="FFFFFF", keep_fmt=False)

    for r_idx, ar in enumerate(audit_results):
        row = tbl.add_row()
        st = ar.get("status", "UNASSESSED")
        val_map = {
            "host": ar.get("ip") or ar.get("hostname") or "",
            "stt": ar.get("stt") or "",
            "title": ar.get("title") or "",
            "status": f"{st} ({RESULT_VI.get(st, st)})",
            "actual_value": ar.get("actual_value") or "",
            "note": ar.get("note") or "",
            "title_vi": ar.get("actual_summary_vi") or ar.get("title") or "",
            "auto_status": ar.get("auto_status") or "",
        }
        for c_idx, col in enumerate(enabled_cols):
            k = col.get("key", "")
            val = val_map.get(k)
            if val is None:
                custom_vals = ar.get("custom_columns") or {}
                val = custom_vals.get(k) or col.get("defaultValue") or col.get("value") or ""
            cell = row.cells[c_idx]
            if r_idx % 2 == 1 and k != "status":
                shade_cell(cell, "F7F9FC")
            set_cell(cell, val, keep_fmt=False)
            if k == "status":
                style_cell(cell, RESULT_DOCX, st)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(out_path))


def generate_xlsx(data: dict, out_path: Path):
    proj = data["project"]
    hosts = data.get("hosts", [])
    va_groups = data.get("va_groups", [])
    audit_results = data.get("audit_results", [])
    summary = data.get("audit_summary", {})
    cols = [c for c in data.get("columns", []) if c.get("enabled", True) is not False]

    wb = openpyxl.Workbook()
    thin = Side(style="thin", color="FF808080")
    border = Border(left=thin, right=thin, top=thin, bottom=thin)

    def hdr_style(cell):
        cell.font = Font(name="Times New Roman", size=10, bold=True, color=WHITE)
        cell.fill = PatternFill("solid", fgColor=NAVY)
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = border

    def body_style(cell, align="left"):
        cell.font = Font(name="Times New Roman", size=10, color=BLACK)
        cell.alignment = Alignment(horizontal=align, vertical="center", wrap_text=True)
        cell.border = border

    # Sheet 1: Tong_Quan
    s1 = wb.active
    s1.title = "Tong_Quan"
    s1.append(["Hạng mục", "Giá trị"])
    for c in s1[1]:
        hdr_style(c)
    overview_rows = [
        ("Mã dự án", proj.get("code", "")),
        ("Tên dự án", proj.get("name", "")),
        ("Khách hàng", proj.get("customer_name", "")),
        ("Tổng số thiết bị", len(hosts)),
        ("Tỉ lệ Đạt Audit (%)", summary.get("pass_rate", 0)),
        ("Tổng tiêu chí Audit", summary.get("total", 0)),
        ("Không áp dụng (N/A)", summary.get("counts", {}).get("N/A", 0)),
        ("Tóm tắt điều hành", proj.get("executive_summary_vi") or need("Tóm tắt hiện trạng")),
    ]
    for r_i, (k, v) in enumerate(overview_rows, 2):
        s1.append([k, v])
        body_style(s1.cell(r_i, 1))
        s1.cell(r_i, 1).font = Font(name="Times New Roman", size=10, bold=True)
        body_style(s1.cell(r_i, 2))
        if MISSING_MARK in str(v):
            s1.cell(r_i, 2).fill = PatternFill("solid", fgColor=YELLOW)
    s1.column_dimensions["A"].width = 28
    s1.column_dimensions["B"].width = 72

    # Sheet 2: Tai_San
    s_hosts = wb.create_sheet("Tai_San")
    s_hosts.append(["STT", "Hostname", "IP", "MAC", "Hệ điều hành", "Ảo hóa", "Credentialed"])
    for c in s_hosts[1]:
        hdr_style(c)
    for i, h in enumerate(hosts, 1):
        s_hosts.append([i, h.get("hostname", ""), h.get("ip", ""), h.get("mac", ""), h.get("os_raw", ""), h.get("virt_platform", ""), "Có" if h.get("is_credentialed") else "Không"])
        for col_i in range(1, 8):
            body_style(s_hosts.cell(i + 1, col_i))

    # Sheet 3: Nhom_VA
    s2 = wb.create_sheet("Nhom_VA")
    s2.append(["Mã", "Sản phẩm", "Hành động", "Mức độ", "Tiêu đề", "Crit", "High", "Med", "Low", "CVSS Max", "Mô tả", "Ảnh hưởng", "Khuyến nghị"])
    for c in s2[1]:
        hdr_style(c)
    for i, g in enumerate(va_groups, 1):
        lvl = SEV_INT.get(int(g.get("max_severity") or 0), "Thông tin")
        s2.append([
            f"MC-{i:02d}", g.get("product", ""), g.get("action_type", ""), lvl,
            g.get("title_vi", ""), g.get("count_crit", 0), g.get("count_high", 0),
            g.get("count_med", 0), g.get("count_low", 0), float(g.get("max_cvss") or 0),
            g.get("description_vi") or "", g.get("impact_vi") or need("Ảnh hưởng"), g.get("solution_vi") or "",
        ])
        r_idx = i + 1
        for col_i in range(1, 14):
            body_style(s2.cell(r_idx, col_i))
        sev_cell = s2.cell(r_idx, 4)
        sev_cell.fill = PatternFill("solid", fgColor=SEV_FILL.get(lvl, WHITE))
        sev_cell.font = Font(name="Times New Roman", size=10, bold=True, color=SEV_FONT.get(lvl, BLACK))

    # Sheet 4: Chi_Tiet_Audit
    s3 = wb.create_sheet("Chi_Tiet_Audit")
    headers = ["Host", "STT", "Tiêu đề", "Trạng thái", "Giá trị thực tế", "Ghi chú"]
    extra_custom_cols = [c for c in cols if str(c.get("key", "")).startswith("custom_")]
    headers += [c.get("label", c.get("key")) for c in extra_custom_cols]
    s3.append(headers)
    for c in s3[1]:
        hdr_style(c)
    for i, ar in enumerate(audit_results, 2):
        st = ar.get("status", "UNASSESSED")
        row_vals = [
            ar.get("ip") or ar.get("hostname") or "",
            ar.get("stt") or "",
            ar.get("title") or "",
            f"{st} ({RESULT_VI.get(st, st)})",
            ar.get("actual_value") or "",
            ar.get("note") or "",
        ]
        for ec in extra_custom_cols:
            row_vals.append(ec.get("defaultValue") or ec.get("value") or "")
        s3.append(row_vals)
        for col_i in range(1, len(row_vals) + 1):
            body_style(s3.cell(i, col_i))
        bg_f, fg_c = RESULT_FILL_XLSX.get(st, ("FFF2F2F2", "FF595959"))
        st_cell = s3.cell(i, 4)
        st_cell.fill = PatternFill("solid", fgColor=bg_f)
        st_cell.font = Font(name="Times New Roman", size=10, bold=True, color=fg_c)

    for ws in wb.worksheets:
        for col in ws.columns:
            max_len = max((len(str(cell.value or "")) for cell in col), default=10)
            ws.column_dimensions[get_column_letter(col[0].column)].width = min(56, max(12, max_len + 4))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    wb.save(str(out_path))


if __name__ == "__main__":
    mode = sys.argv[1]  # docx | xlsx
    json_path = Path(sys.argv[2])
    out_path = Path(sys.argv[3])
    sample_path = Path(sys.argv[4]) if len(sys.argv) > 4 else Path("")

    payload = json.loads(json_path.read_text(encoding="utf-8"))
    if mode == "docx":
        generate_docx(payload, sample_path, out_path)
    else:
        generate_xlsx(payload, out_path)
