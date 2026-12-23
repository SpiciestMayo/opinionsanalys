import argparse
import calendar
from collections import Counter
from datetime import date, timedelta
import json
from pathlib import Path
import re
from urllib.parse import quote, urlparse
from urllib.request import Request, urlopen

from bs4 import BeautifulSoup


YEARS = (2018, 2022, 2026, 2030)
ARTICLE = "Opinionsundersökningar_inför_riksdagsvalet_i_Sverige_"
CORE = {"V", "S", "MP", "C", "L", "M", "KD", "SD"}
MONTHS = (
    "januari februari mars april maj juni juli augusti september oktober november december"
    .split()
)
MONTH = "|".join(MONTHS)
DAY = re.compile(rf"\b(\d{{1,2}})\.?\s+({MONTH})(?:\s+(\d{{4}}))?\b")
ALIASES = {
    "FP": "L", "F!": "FI", "FI": "FI", "Övriga": "ÖVR", "Andra": "ÖVR",
    "Övr": "ÖVR", "ÖVR": "ÖVR",
}
NON_PARTIES = re.compile(r"block|spärr|partier|källa|period", re.IGNORECASE)


def clean(tag):
    return " ".join(tag.get_text(" ", strip=True).split())


def percent(value):
    value = value.replace("−", "-")
    match = re.fullmatch(r"\s*(\d{1,3}(?:[.,]\d+)?)\s*([+*-]?)\s*%?\s*", value)
    if not match:
        return None, False
    result = float(match[1].replace(",", ".")) + {"+": .25, "-": -.25}.get(match[2], 0)
    return (result, bool(match[2])) if 0 <= result <= 100 else (None, False)


def date_period(text):
    normalized = text.lower().replace("sept.", "september").replace("febr/", "februari/")
    candidates = list(re.finditer(r"\b20\d{2}\b", normalized))
    if not candidates:
        raise ValueError(f"Saknar årtal: {text}")
    year = int(candidates[-1][0])
    explicit = list(DAY.finditer(normalized))
    if explicit:
        end = explicit[-1]
        return date(int(end[3] or year), MONTHS.index(end[2]) + 1, int(end[1])), True
    months = list(re.finditer(rf"\b({MONTH})\b", normalized))
    if not months:
        raise ValueError(f"Saknar månad: {text}")
    month = MONTHS.index(months[-1][0]) + 1
    early = re.search(r"början|(?:\(|-)(1)\b", normalized)
    late = re.search(r"slutet|(?:\(|-)(2)\b", normalized)
    day = 7 if early else 23 if late else 15
    return date(year, month, day), False


def reference_info(row, references):
    source = None
    dates = []
    for link in row.select("a.external, sup.reference a"):
        href = link.get("href", "")
        reference = references.get(href[1:]) if href.startswith("#") else None
        if reference:
            if not source:
                source = next(
                    (a["href"] for a in reference.select("a.external[href]")
                     if urlparse(a["href"]).scheme in ("https", "http")),
                    None,
                )
            # Citation text after the title contains its publication date, followed
            # in many cases by archive and retrieval dates.
            body = clean(reference.select_one(".reference-text") or reference)
            body = re.split(r"arkiverad|läst|hämtad", body, maxsplit=1, flags=re.I)[0].lower()
            body = re.sub(r"https?://\S+", "", body)
            body = re.sub(r"”[^”]*”|“[^”]*”", "", body)
            for match in DAY.finditer(body):
                if match[3]:
                    try:
                        dates.append(date(int(match[3]), MONTHS.index(match[2]) + 1, int(match[1])))
                    except ValueError:
                        continue
        elif not source and urlparse(href).scheme in ("https", "http"):
            source = href
    return source, dates


def table_parties(rows):
    for row in rows[:8]:
        labels = [clean(cell) for cell in row.find_all(["th", "td"], recursive=False)]
        labels = [ALIASES.get(label, label) for label in labels]
        if CORE.issubset(labels):
            columns = [
                (index + 1, label) for index, label in enumerate(labels)
                if label and not NON_PARTIES.search(label)
            ]
            offset = 0
            for cell in rows[0].find_all(["th", "td"], recursive=False):
                width = int(cell.get("colspan", 1))
                if width == 1 and ALIASES.get(clean(cell)) == "ÖVR" and "ÖVR" not in labels:
                    columns.append((offset, "ÖVR"))
                offset += width
            return columns
    return []


def parse(html, year, url):
    soup = BeautifulSoup(html, "html.parser")
    references = {item["id"]: item for item in soup.select("li[id^=cite_note]")}
    # Keep reference anchors for provenance but remove them when reading data cells.
    for tag in soup.select("span.sortkey, span.sr-only"):
        tag.decompose()
    polls = []
    institutes = set()
    for table in soup.select("table.wikitable"):
        rows = [row for row in table.find_all("tr") if row.find_parent("table") is table]
        columns = table_parties(rows)
        if not columns or not clean(rows[0]).startswith("Period"):
            continue
        heading = table.find_previous(["h2", "h3", "h4", "h5"])
        if not heading:
            continue
        name = heading.get_text(" ", strip=True).split(" [", 1)[0].strip()
        if name == "Medelvärde":
            continue
        exit_poll = "vallokal" in name.lower()
        institute = name
        if name.startswith(("Verian", "Sifo")):
            institute = "Verian / Sifo"
        elif name.startswith("Demoskop ("):
            institute = "Demoskop"
        elif name.startswith("Demoskop /"):
            institute = "Demoskop/Inizio"
        if not exit_poll:
            institutes.add(institute)
        anchor = heading.get("id") or name.replace(" ", "_")
        for row in rows:
            cells = row.find_all(["th", "td"], recursive=False)
            if len(cells) <= max(index for index, _ in columns):
                continue
            source, candidates = reference_info(row, references)
            for tag in row.select("sup.reference"):
                tag.decompose()
            label = clean(cells[0])
            if not label or label.startswith(("Period", "Valet ", "Valresultat ")):
                continue
            values = {}
            rounded = {}
            for index, party in columns:
                raw = clean(cells[index])
                value, is_rounded = percent(raw)
                if value is not None:
                    values[party] = value
                if is_rounded:
                    rounded[party] = raw
            if not CORE.intersection(values):
                continue
            period_end, exact = date_period(label)
            if year == 2018 and institute == "Yougov" and label.lower() == "september 2018":
                # The linked final pre-election poll was archived on 4 September.
                period_end = date(2018, 9, 4)
            probable = [
                day for day in candidates if
                period_end - timedelta(days=0 if exact else 14) <= day
                <= period_end + timedelta(days=21 if exact else 28)
            ]
            published = min(probable, default=None)
            if exit_poll:
                published = None
            entry = {
                "date": (published or period_end).isoformat(),
                "period": label,
                "dateBasis": "publication" if published else "period" if exact else "approximate",
                "institute": "SVT VALU" if exit_poll else institute,
                "cycle": year,
                "values": values,
                "source": source or f"{url}#{quote(anchor)}",
            }
            if rounded:
                entry["rounded"] = rounded
            if exit_poll:
                entry["exitPoll"] = True
            polls.append(entry)
    if not institutes or not polls:
        raise ValueError(f"Inga institut eller mätningar hittades {year}")
    return polls, sorted(institutes)


def main():
    parser = argparse.ArgumentParser(description="Bygg en datasnapshot från svenska Wikipedia.")
    parser.add_argument("--html-dir", type=Path, help="Läs cachade HTML-sidor från en katalog.")
    parser.add_argument("--output", type=Path, default=Path("site/data/polls.json"))
    args = parser.parse_args()
    sources, institutes, polls = {}, {}, []
    for year in YEARS:
        url = f"https://sv.wikipedia.org/wiki/{quote(ARTICLE + str(year))}"
        if args.html_dir:
            html = (args.html_dir / f"{year}.html").read_bytes()
        else:
            request = Request(url, headers={
                "User-Agent": "Opinionsanalys/1.0 (https://github.com/SpiciestMayo/opinionsanalys)"
            })
            with urlopen(request, timeout=30) as response:
                html = response.read()
        entries, institutes[year] = parse(html, year, url)
        sources[year] = url
        polls.extend(entries)
    unique = {}
    for entry in polls:
        key = (entry["cycle"], entry["institute"], entry["date"], tuple(sorted(entry["values"].items())))
        unique.setdefault(key, entry)
    polls = sorted(unique.values(), key=lambda p: (p["date"], p["institute"], p["period"]))
    data = {"sources": sources, "institutes": institutes, "polls": polls}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temporary = args.output.with_suffix(".tmp")
    temporary.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    temporary.replace(args.output)
    for year, amount in sorted(Counter(p["cycle"] for p in polls if not p.get("exitPoll")).items()):
        print(f"{year}: {amount} mätningar, {len(institutes[year])} institut")


if __name__ == "__main__":
    main()
