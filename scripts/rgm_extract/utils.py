"""Shared helpers: deterministic ids, name normalisation, text utilities."""
from __future__ import annotations

import hashlib
import re
from datetime import date, datetime
from typing import Any, Iterable, Optional

from openpyxl.utils import get_column_letter

ACRONYMS = {
    "NTS", "GTS", "CIW", "ROI", "ROS", "RSV", "COGS", "OI", "BB", "BME", "FWB", "USD", "LC",
    "EAN", "UPC", "PPG", "GMC", "ID", "PK", "AG", "NSV", "GP", "VC", "RM", "SAP", "POS", "DD",
    "SF", "LTA", "TPO", "VF", "UOM", "ISP", "NIV", "GSV", "CU", "APAC", "AU", "KPI", "DS",
}


def stable_id(*parts: Any, length: int = 20) -> str:
    raw = "␟".join("" if p is None else str(p) for p in parts)
    return hashlib.sha1(raw.encode("utf-8")).hexdigest()[:length]


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 16), b""):
            h.update(chunk)
    return h.hexdigest()


def col_letter(idx: int) -> str:
    return get_column_letter(idx)


def cell_text(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def is_blank(value: Any) -> bool:
    return cell_text(value) == ""


def is_placeholder(value: Optional[str]) -> bool:
    """'-', 'N/A', blank: the STTM's way of saying 'nothing defined here'."""
    if value is None:
        return True
    v = value.strip().strip("'").strip()
    return v in {"", "-", "–", "N/A", "NA", "n/a", "na", "None"}


CURRENCY_SUFFIX = re.compile(r"_(LC|USD)$")


def concept_key(name: str, keep_parens: bool = False) -> str:
    """Normalise a column / business name into a concept key.

    ``KENVUE_GROSS_PROFIT_INCR_LC`` -> ``KENVUE_GROSS_PROFIT_INCR``
    ``K-ROI`` -> ``K_ROI``; ``%VOLUME_UPLIFT`` -> ``VOLUME_UPLIFT_PCT``
    ``Retail_Gross_Profit_%`` / ``RETAIL_GROSS_PROFIT_PERCENT`` -> ``RETAIL_GROSS_PROFIT_PCT``
    ``Lift_factor_(m103)`` -> ``LIFT_FACTOR``
    """
    s = name.strip()
    if not keep_parens:
        s = re.sub(r"\([^)]*\)", " ", s)  # drop parentheticals
    pct = "%" in s or re.search(r"(?i)\bpercent\b|_percent\b|percent$", s) is not None
    s = s.replace("%", " ")
    s = re.sub(r"(?i)percent", " ", s)
    s = re.sub(r"[^A-Za-z0-9]+", "_", s).strip("_").upper()
    s = CURRENCY_SUFFIX.sub("", s)
    s = re.sub(r"_+", "_", s).strip("_")
    if pct and s:
        s = f"{s}_PCT"
    return s


def currency_of(name: str) -> Optional[str]:
    m = CURRENCY_SUFFIX.search(name.strip().upper())
    return m.group(1) if m else None


def prettify(name: str) -> str:
    """Turn a technical column name into readable words, keeping acronyms."""
    s = name.strip()
    pct = s.startswith("%") or s.endswith("%") or s.upper().endswith("_PCT")
    s = s.replace("%", " ")
    if s.upper().endswith("_PCT"):
        s = s[:-4]
    words = [w for w in re.split(r"[_\s]+", s) if w]
    if len(words) >= 2 and len(words[0]) == 1 and words[1].upper() in ACRONYMS:
        words = [f"{words[0].upper()}-{words[1].upper()}"] + words[2:]
    out = []
    for w in words:
        if "-" in w:
            out.append(w)
        elif w.upper() in ACRONYMS:
            out.append(w.upper())
        elif re.match(r"^i[A-Z]", w):  # iGP, iNTS
            out.append(w)
        elif w.isupper() or w.islower():
            out.append(w.capitalize())
        else:
            out.append(w)
    text = " ".join(out)
    if pct:
        text = f"{text} %"
    return text


def phrase(name: str) -> str:
    """Normalised word sequence used for formula token matching."""
    s = name.replace("%", " % ")
    s = re.sub(r"[^A-Za-z0-9%]+", " ", s).upper()
    return re.sub(r"\s+", " ", s).strip()


def first_line(text: str) -> str:
    for line in text.splitlines():
        if line.strip():
            return line.strip()
    return text.strip()


def compact(text: str, limit: int = 400) -> str:
    t = re.sub(r"\s+", " ", text).strip()
    return t if len(t) <= limit else t[: limit - 1] + "…"


def dedupe(seq: Iterable[Any]) -> list[Any]:
    seen = set()
    out = []
    for x in seq:
        if x not in seen:
            seen.add(x)
            out.append(x)
    return out


MONTHS = {m: i for i, m in enumerate(
    ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}

DATE_RE = re.compile(
    r"(?P<d>\d{1,2})(?:st|nd|rd|th)?\s*(?P<m>[A-Za-z]{3,9})\.?\s*(?:(?P<y4>\d{4})|['’]\s*(?P<y2>\d{2}))\b"
)


def find_dates(text: str) -> list[tuple[str, Optional[str]]]:
    """Return (raw text, ISO date or None) for date-like phrases in ``text``.

    Only months we can read unambiguously are converted; anything else keeps
    the raw text with ``None`` so nothing is guessed.
    """
    out = []
    for m in DATE_RE.finditer(text):
        mon = MONTHS.get(m.group("m")[:3].lower())
        iso = None
        if mon:
            # a two-digit year only counts when written with an apostrophe (Aug'25);
            # "5th Oct 10" in a worked example is a value, not the year 2010
            y = int(m.group("y4")) if m.group("y4") else 2000 + int(m.group("y2"))
            try:
                iso = date(y, mon, int(m.group("d"))).isoformat()
            except ValueError:
                iso = None
        out.append((m.group(0), iso))
    return out


# Fully qualified table names: catalog.schema.table(.column) where the first part is
# snake_case, or schema.table written in lower snake_case.
TABLE_RE = re.compile(
    r"\b[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]*(?:(?:\.[A-Za-z_][A-Za-z0-9_]*){2,3}|\.[a-z][a-z0-9]*_[a-z0-9_]*)\b"
)


def find_tables(text: str) -> list[str]:
    return dedupe(m.group(0) for m in TABLE_RE.finditer(text or ""))
