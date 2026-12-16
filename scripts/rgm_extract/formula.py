"""Formula tokenisation: resolve the names used inside an STTM expression to
known concepts, source columns or parameters, without changing the expression.

The *technical* formula is always the exact STTM text. The *business* formula
is a mechanical rewrite of that text where each resolved name is replaced by
its display name and ``/``, ``*`` become ``÷``, ``×``. Nothing is added.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Optional

from .utils import concept_key, phrase

IDENT_RE = re.compile(r"[A-Za-z%][A-Za-z0-9%]*(?:_[A-Za-z0-9%]*)+")
OPERATOR_RE = re.compile(r"[+\-*/÷×()]|\bsum\s*\(|\bcase\b|\bwhen\b|\bif\b", re.I)
STOPWORDS = {
    "CASE", "WHEN", "THEN", "ELSE", "END", "IS", "NULL", "AND", "OR", "NOT", "IN", "IF", "SUM", "OF", "THE",
    "ON", "A", "AN", "BY", "TO", "FROM", "WITH", "FOR", "AT", "AS", "PER", "WHERE", "ONLY", "BE", "HAS",
    "USING", "DERIVED", "CALCULATED", "LVL", "LEVEL", "WEEK", "APPORTIONED", "BASED", "RATE", "%",
}


@dataclass
class Component:
    text: str
    kind: str  # concept | source_column | parameter | unresolved
    concept_key: Optional[str] = None
    approximate: bool = False


@dataclass
class ParsedFormula:
    text: str
    components: list[Component] = field(default_factory=list)
    unresolved: list[str] = field(default_factory=list)
    is_calculation: bool = False


class ConceptIndex:
    """Lookup of names -> concept keys (exact keys and multi-word phrases)."""

    def __init__(self) -> None:
        self.keys: set[str] = set()
        self.phrases: dict[str, str] = {}
        self.prio: dict[str, int] = {}
        self.max_len = 1

    def add_key(self, key: str) -> None:
        if key:
            self.keys.add(key)
            self.add_phrase(key.replace("_", " "), key, priority=2)
            if key.endswith("_PCT"):
                base = key[:-4].replace("_", " ")
                self.add_phrase(base + " %", key, priority=2)
                self.add_phrase(base + " PERCENT", key, priority=2)

    def add_phrase(self, text: str, key: str, priority: int = 1) -> None:
        """Register a phrase. Lower priority number wins; ties keep the first writer."""
        p = phrase(text)
        if not p:
            return
        if p not in self.phrases or priority < self.prio[p]:
            self.phrases[p] = key
            self.prio[p] = priority
        self.max_len = max(self.max_len, len(p.split()))

    def resolve_identifier(self, ident: str) -> tuple[Optional[str], bool]:
        k = concept_key(ident)
        if k in self.keys:
            return k, False
        # tolerate simple plural typos ("Retails_Scan_Units")
        parts = k.split("_")
        for i, w in enumerate(parts):
            if w.endswith("S") and len(w) > 3:
                alt = "_".join(parts[:i] + [w[:-1]] + parts[i + 1:])
                if alt in self.keys:
                    return alt, True
        return None, False

    def match_words(self, words: list[str]) -> list[tuple[int, int, str]]:
        """Greedy longest phrase matches over a word list -> (start, end, key)."""
        out = []
        i = 0
        while i < len(words):
            found = None
            for n in range(min(self.max_len, len(words) - i), 0, -1):
                cand = " ".join(words[i:i + n])
                if cand in self.phrases:
                    found = (i, i + n, self.phrases[cand])
                    break
            if found:
                out.append(found)
                i = found[1]
            else:
                i += 1
        return out


def is_single_identifier(expr: str) -> bool:
    e = expr.strip()
    return bool(re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*", e)) or bool(re.fullmatch(r"[\"'].*[\"']", e))


def parse_formula(expr: str, index: ConceptIndex, identifiers_are_sources: bool,
                  self_key: Optional[str] = None) -> ParsedFormula:
    pf = ParsedFormula(text=expr, is_calculation=bool(OPERATOR_RE.search(expr)))
    text = expr
    placeholders: list[str] = []

    def take_ident(m: re.Match) -> str:
        ident = m.group(0)
        rest = text[m.end():m.end() + 8].lower()
        before = text[max(0, m.start() - 1):m.start()]
        if before in ("`", "'", '"') or rest.startswith(("`", "(")):
            pf.components.append(Component(ident, "source_column"))
            placeholders.append(ident)
            return " ; "
        if rest.strip().startswith("rate"):
            pf.components.append(Component(f"{ident} rate", "parameter"))
        else:
            key, approx = index.resolve_identifier(ident)
            if key:
                pf.components.append(Component(ident, "concept", key, approx))
            elif identifiers_are_sources:
                pf.components.append(Component(ident, "source_column"))
            else:
                pf.components.append(Component(ident, "unresolved"))
                pf.unresolved.append(ident)
        placeholders.append(ident)
        return " ; "

    text = re.sub(r"'[^']*'", " ", text)  # string literals are values, not references
    remaining = IDENT_RE.sub(take_ident, text)
    # Phrase matching on the remaining words (split on operators/punctuation)
    for chunk in re.split(r"[;+\-*/÷×()=,<>]|\b(?:then|else|when|case)\b", remaining, flags=re.I):
        words = phrase(chunk).split()
        if not words:
            continue
        matches = index.match_words(words)
        used = set()
        for s, e, key in matches:
            pf.components.append(Component(" ".join(words[s:e]), "concept", key))
            used.update(range(s, e))
        # mark "<concept> rate" style parameters
        leftover = [w for i, w in enumerate(words) if i not in used]
        for w in leftover:
            if w in STOPWORDS or re.fullmatch(r"[\d.]+%?", w) or len(w) <= 2:
                continue
            if w.isupper() and len(w) >= 4 and re.fullmatch(r"[A-Z0-9]+", w) and identifiers_are_sources and len(leftover) == 1:
                pf.components.append(Component(w, "source_column"))
                continue
            # free-text words are not reported as unresolved references
    # de-duplicate components while keeping order
    seen = set()
    uniq = []
    for c in pf.components:
        k = (c.kind, c.concept_key or c.text)
        if k in seen or (c.kind == "concept" and c.concept_key == self_key):
            continue
        seen.add(k)
        uniq.append(c)
    pf.components = uniq
    return pf


def business_rewrite(expr: str, pf: ParsedFormula, display: dict[str, str]) -> str:
    """Replace resolved names by display names; make operators readable."""
    out = expr
    for c in sorted(pf.components, key=lambda c: -len(c.text)):
        if c.kind != "concept" or not c.concept_key:
            continue
        name = display.get(c.concept_key)
        if not name:
            continue
        if "_" in c.text:
            out = re.sub(re.escape(c.text), name, out)
        else:
            words = c.text.split()
            pattern = r"(?<![A-Za-z0-9_])" + r"[\s_]+".join(re.escape(w) for w in words) + r"(?![A-Za-z0-9_])"
            out = re.sub(pattern, name, out, flags=re.I)
    out = out.replace("*", " × ").replace("/", " ÷ ")
    out = re.sub(r"[ \t]+", " ", out)
    out = re.sub(r"\s*\n\s*", " ", out)
    return out.strip()


def verbalise(business: str) -> str:
    s = business.replace("÷", " divided by ").replace("×", " multiplied by ")
    s = re.sub(r"(?<=\s)-(?=\s)", " minus ", s)
    s = re.sub(r"\s-\s?|(?<=\w)-(?=\s)", " minus ", s)
    s = s.replace("+", " plus ")
    return re.sub(r"\s+", " ", s).strip()
