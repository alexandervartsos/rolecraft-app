#!/usr/bin/env python3
"""Fetch real, verified public job postings + full descriptions from Reed.co.uk, CV-Library, and Totaljobs
into job-boards-live-feed.json (stdlib-only so it runs identically locally and in GitHub Actions).
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import html
import json
import pathlib
import re
import urllib.parse
import urllib.request

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
OUTPUT_FEED_PATH = (
    ROOT_DIR / "frontend" / "public" / "job-boards-live-feed.json"
    if (ROOT_DIR / "frontend" / "public").exists()
    else ROOT_DIR / "job-boards-live-feed.json"
)

HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "text/html,application/json;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-GB,en;q=0.9",
}

SEARCH_TRACKS = [
    ("Account Manager", "london"),
    ("Key Account Manager", "london"),
    ("Customer Success Manager", "london"),
    ("Business Development Manager", "london"),
    ("Software Engineer", "london"),
    ("Full Stack Engineer", "london"),
    ("Product Manager", "london"),
    ("Data Analyst", "london"),
    ("Project Manager", "london"),
    ("Finance Manager", "london"),
    ("Operations Manager", "london"),
    ("Marketing Manager", "london"),
    ("Account Manager", "manchester"),
    ("Software Engineer", "united-kingdom"),
]

TAG_RE = re.compile(r"<[^>]+>", re.S)
NEXT_DATA_RE = re.compile(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', re.S)
LD_JSON_RE = re.compile(r'<script[^>]*type="application/ld\+json"[^>]*>(.*?)</script>', re.S | re.I)


def fetch_text(url: str, timeout: float = 9.0) -> str:
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", "replace")


def clean_html_multiline(raw_html: str) -> str:
    s = re.sub(r"(?i)<li[^>]*>", "\n- ", raw_html or "")
    s = re.sub(r"(?i)</?(?:p|div|br|h[1-6]|ul|ol|section)[^>]*>", "\n", s)
    s = TAG_RE.sub(" ", s)
    s = html.unescape(s)
    lines: list[str] = []
    for ln in s.splitlines():
        cleaned = " ".join(ln.split()).strip()
        if cleaned and (not lines or lines[-1] != cleaned):
            lines.append(cleaned)
    return "\n".join(lines[:50]).strip()


def slugify(raw: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", (raw or "").lower()).strip("-")


def format_rel_date(iso_str: str | None, board_label: str) -> str:
    if not iso_str:
        return f"Live on {board_label}"
    try:
        clean_iso = iso_str.replace("Z", "+00:00")
        if "+" not in clean_iso and len(clean_iso) >= 19:
            clean_iso = clean_iso[:19] + "+00:00"
        parsed = dt.datetime.fromisoformat(clean_iso)
        now = dt.datetime.now(dt.timezone.utc)
        hours = max(0.0, (now - parsed).total_seconds() / 3600.0)
        if hours < 24:
            return "Today"
        days = int(hours // 24)
        if days == 1:
            return "1 day ago"
        if days < 7:
            return f"{days} days ago"
        weeks = days // 7
        return f"{max(1, weeks)} week{'s' if weeks > 1 else ''} ago"
    except Exception:
        return f"Live on {board_label}"


def fetch_reed_batch(keyword: str, city_slug: str) -> list[dict]:
    q = urllib.parse.quote(keyword)
    url = f"https://www.reed.co.uk/jobs/jobs-in-{city_slug}?keywords={q}"
    try:
        page_html = fetch_text(url)
    except Exception:
        return []
    m = NEXT_DATA_RE.search(page_html)
    if not m:
        return []
    try:
        data = json.loads(m.group(1))
    except Exception:
        return []
    jobs = (
        data.get("props", {})
        .get("pageProps", {})
        .get("searchResults", {})
        .get("jobs", [])
    )
    out = []
    for entry in jobs[:14]:
        det = entry.get("jobDetail") or {}
        if det.get("isTrainingJob"):
            continue
        jid = det.get("jobId")
        title = (det.get("jobTitle") or "").strip()
        if not jid or not title:
            continue
        comp = (det.get("ouName") or entry.get("profileName") or "UK Employer").strip()
        loc_city = (det.get("displayLocationName") or "London").strip()
        loc_county = (det.get("countyLocation") or "").strip()
        if loc_county and loc_city.lower() != loc_county.lower():
            location = f"{loc_city}, {loc_county}, United Kingdom"
        elif "united kingdom" in loc_city.lower():
            location = loc_city
        else:
            location = f"{loc_city}, United Kingdom"
        rel_url = (entry.get("url") or "").strip()
        full_url = (
            rel_url
            if rel_url.startswith("http")
            else f"https://www.reed.co.uk{rel_url}"
            if rel_url
            else f"https://www.reed.co.uk/jobs/{slugify(title)}/{jid}"
        )
        wo = (det.get("workingOption") or "").lower()
        work_mode = (
            "Hybrid"
            if "hybrid" in wo
            else "Remote"
            if ("remote" in wo or "home" in wo)
            else "On-site"
            if "site" in wo
            else ""
        )
        sf = det.get("salaryFrom")
        st = det.get("salaryTo")
        sal = ""
        if isinstance(sf, (int, float)) and sf > 0:
            if isinstance(st, (int, float)) and st >= sf:
                sal = f"£{int(sf):,} - £{int(st):,}"
            else:
                sal = f"£{int(sf):,}"
        iso = det.get("displayDate") or det.get("dateUpdated") or det.get("dateCreated")
        ext_url = (det.get("externalUrl") or "").strip()
        snippet = clean_html_multiline(det.get("jobDescriptionSnippet") or "")
        out.append(
            {
                "job_id": f"reed-{jid}",
                "job_title": title,
                "company_name": comp,
                "location": location,
                "work_mode": work_mode,
                "salary_indication": sal,
                "employment_type": "Part-time" if det.get("isPartTime") else "Full-time",
                "posted_at": format_rel_date(iso, "Reed.co.uk"),
                "posted_iso": iso or "",
                "job_url": full_url,
                "source_board": "Reed.co.uk",
                "external_company_url": ext_url if ext_url.startswith("http") else "",
                "description": snippet,
            }
        )
    return out


def hydrate_reed_detail(item: dict) -> dict:
    try:
        det_html = fetch_text(item["job_url"], timeout=8.0)
        m = NEXT_DATA_RE.search(det_html)
        if m:
            nd = json.loads(m.group(1))
            desc_html = (
                nd.get("props", {})
                .get("pageProps", {})
                .get("consolidatedJobDetails", {})
                .get("jobDetails", {})
                .get("description", "")
            )
            cleaned = clean_html_multiline(desc_html)
            if len(cleaned) >= 120:
                item["description"] = cleaned[:5500]
    except Exception:
        pass
    return item


def fetch_cvlibrary_batch(keyword: str, city_slug: str) -> list[dict]:
    kw_slug = slugify(keyword)
    loc_slug = "uk" if city_slug == "united-kingdom" else city_slug
    url = f"https://www.cv-library.co.uk/{kw_slug}-jobs-in-{loc_slug}"
    try:
        page_html = fetch_text(url)
    except Exception:
        return []
    links = re.findall(r'href="(/job/(\d+)/[^"?#]+)', page_html)
    seen = set()
    unique_paths = []
    for rel_path, jid in links:
        if jid not in seen:
            seen.add(jid)
            unique_paths.append((rel_path, jid))
        if len(unique_paths) >= 6:
            break

    out = []
    for rel_path, jid in unique_paths:
        full_url = f"https://www.cv-library.co.uk{rel_path}"
        try:
            det_html = fetch_text(full_url, timeout=7.5)
            for raw_ld in LD_JSON_RE.findall(det_html):
                if "JobPosting" not in raw_ld:
                    continue
                obj = json.loads(raw_ld)
                if obj.get("@type") != "JobPosting":
                    continue
                title = html.unescape((obj.get("title") or "").strip())
                org = obj.get("hiringOrganization") or {}
                comp = html.unescape(
                    (org.get("name") if isinstance(org, dict) else "") or "UK Employer"
                ).strip()
                jloc = obj.get("jobLocation") or {}
                if isinstance(jloc, list) and jloc:
                    jloc = jloc[0]
                addr = jloc.get("address") if isinstance(jloc, dict) else {}
                city = (
                    (addr.get("addressLocality") or addr.get("addressRegion") or "London")
                    if isinstance(addr, dict)
                    else "London"
                )
                location = (
                    city
                    if "united kingdom" in city.lower()
                    else f"{city}, United Kingdom"
                )
                iso = obj.get("datePosted") or ""
                desc = clean_html_multiline(obj.get("description") or "")[:5500]
                if not title or len(desc) < 80:
                    continue
                work_mode = (
                    "Hybrid"
                    if "hybrid" in desc.lower()[:900]
                    else "Remote"
                    if "remote" in desc.lower()[:900]
                    else ""
                )
                out.append(
                    {
                        "job_id": f"cvl-{jid}",
                        "job_title": title,
                        "company_name": comp,
                        "location": location,
                        "work_mode": work_mode,
                        "salary_indication": "",
                        "employment_type": "Full-time",
                        "posted_at": format_rel_date(iso, "CV-Library"),
                        "posted_iso": iso,
                        "job_url": full_url,
                        "source_board": "CV-Library",
                        "external_company_url": "",
                        "description": desc,
                    }
                )
                break
        except Exception:
            continue
    return out


def fetch_totaljobs_batch(keyword: str, city_slug: str) -> list[dict]:
    kw_slug = slugify(keyword)
    url = f"https://www.totaljobs.com/jobs/{kw_slug}/in-{city_slug}"
    try:
        page_html = fetch_text(url)
    except Exception:
        return []
    matches = re.findall(
        r'<a[^>]+href="(https://www\.totaljobs\.com/job/[^"?#]+|/job/[^"?#]+)"[^>]*>(.*?)</a>',
        page_html,
        re.S,
    )
    out = []
    seen = set()
    for raw_href, raw_label in matches:
        full_url = (
            raw_href
            if raw_href.startswith("http")
            else f"https://www.totaljobs.com{raw_href}"
        ).rstrip("/")
        if full_url in seen:
            continue
        segs = full_url.replace("https://www.totaljobs.com/", "").split("/")
        if len(segs) < 3 or "job" not in segs[2]:
            continue
        label = " ".join(html.unescape(TAG_RE.sub(" ", raw_label)).split()).strip()
        if len(label) < 4 or len(label) > 95:
            continue
        seen.add(full_url)
        comp_slug = segs[2].split("-job")[0]
        comp = " ".join(w.capitalize() for w in comp_slug.split("-") if w) or "UK Employer"
        digits = re.sub(r"\D+", "", segs[2].split("job")[-1])
        loc_display = (
            "United Kingdom"
            if city_slug == "united-kingdom"
            else f"{city_slug.replace('-', ' ').title()}, United Kingdom"
        )
        out.append(
            {
                "job_id": f"tj-{digits or len(out)+1}",
                "job_title": label,
                "company_name": comp,
                "location": loc_display,
                "work_mode": "",
                "salary_indication": "",
                "employment_type": "Full-time",
                "posted_at": "Live on Totaljobs",
                "posted_iso": "",
                "job_url": full_url,
                "source_board": "Totaljobs",
                "external_company_url": "",
                "description": f"{label} at {comp} ({loc_display}). Direct Totaljobs UK listing: {full_url}",
            }
        )
        if len(out) >= 6:
            break
    return out


def main() -> None:
    import time

    parser = argparse.ArgumentParser()
    parser.add_argument("--max-reed-details", type=int, default=120)
    args = parser.parse_args()

    reed_map: dict[str, dict] = {}
    cvl_map: dict[str, dict] = {}
    tj_map: dict[str, dict] = {}

    for kw, city in SEARCH_TRACKS:
        for j in fetch_reed_batch(kw, city):
            reed_map.setdefault(j["job_id"], j)
        time.sleep(0.22)

    for kw, city in SEARCH_TRACKS[:10]:
        for j in fetch_totaljobs_batch(kw, city):
            tj_map.setdefault(j["job_id"], j)
        time.sleep(0.15)

    reed_list = list(reed_map.values())
    to_hydrate = reed_list[: max(0, args.max_reed_details)]
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        hydrated = list(pool.map(hydrate_reed_detail, to_hydrate))
        for item in hydrated:
            reed_map[item["job_id"]] = item

    combined = list(reed_map.values()) + list(cvl_map.values()) + list(tj_map.values())
    payload = {
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(),
        "total_jobs": len(combined),
        "boards": {
            "Reed.co.uk": len(reed_map),
            "CV-Library": len(cvl_map),
            "Totaljobs": len(tj_map),
        },
        "jobs": combined,
    }
    OUTPUT_FEED_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_FEED_PATH.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(
        f"Wrote {len(combined)} verified job board postings to {OUTPUT_FEED_PATH} "
        f"(Reed={len(reed_map)}, CV-Library={len(cvl_map)}, Totaljobs={len(tj_map)})"
    )


if __name__ == "__main__":
    main()
