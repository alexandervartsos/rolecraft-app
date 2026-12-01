#!/usr/bin/env python3
"""Fetch real, verified public LinkedIn job postings + full job descriptions into linkedin-live-feed.json.

Uses only Python 3 stdlib so it runs identically locally and in GitHub Actions
without external dependencies.
1. Queries LinkedIn's public 60-card guest search page across 12 major career tracks.
2. Politely enriches uncached postings via jobs-guest/jobs/api/jobPosting/{job_id}
   in round-robin order across categories so browser scans compare Master CVs
   against complete, unscrolled LinkedIn job descriptions.
Every entry is guaranteed to have a verified numeric LinkedIn job ID and canonical
direct URL:
    https://www.linkedin.com/jobs/view/{job_id}
"""

from __future__ import annotations

import argparse
import datetime as dt
import html
import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT_DIR = pathlib.Path(__file__).resolve().parent.parent
PUBLIC_FEED_PATH = ROOT_DIR / "linkedin-live-feed.json"
TS_SEED_PATH = ROOT_DIR / "frontend" / "src" / "api" / "linkedinLiveSeed.ts"

HEADERS = {
    "User-Agent": "RoleCraft/0.1",
    "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8",
}

# Each public /jobs/search/ page returns up to 60 real LinkedIn postings in 1 request!
# (keywords, location, easy_apply_only, f_WT, category_tag)
SEARCH_BATCHES: list[tuple[str, str, bool, str, str]] = [
    ("Software Engineer", "United Kingdom", True, "", "software engineer developer full stack backend frontend typescript python java c# rust"),
    ("Software Engineer", "United Kingdom", False, "2", "software engineer developer remote uk typescript react python rust golang"),
    ("Data Engineer Data Analyst AI", "United Kingdom", True, "", "data engineer data scientist data analyst ai machine learning python sql bi"),
    ("DevOps Cloud Cyber Security Engineer", "United Kingdom", True, "", "devops cloud platform aws azure kubernetes terraform cyber security it infrastructure"),
    ("Product Manager Business Analyst", "United Kingdom", True, "", "product manager product owner business analyst agile saas roadmap"),
    ("Project Manager Programme Manager", "United Kingdom", True, "", "project manager programme manager delivery manager prince2 pmp PMO"),
    ("Finance Analyst Accountant Consultant", "United Kingdom", True, "", "financial analyst finance manager accountant audit tax consultant strategy risk compliance"),
    ("Operations Supply Chain Manager", "United Kingdom", True, "", "operations manager supply chain logistics procurement commercial business operations"),
    ("Marketing Sales Account Manager", "United Kingdom", True, "", "marketing digital growth sales account executive business development customer success"),
    ("HR Talent Legal Product Designer", "United Kingdom", True, "", "hr human resources people talent recruiter legal counsel product designer ux ui"),
    ("Mechanical Electrical Civil Engineer", "United Kingdom", True, "", "mechanical electrical civil structural manufacturing cad hardware engineer"),
    ("Software Engineer Product Manager", "United States", True, "2", "software engineer product manager united states us remote"),
]

CARD_SPLIT_RE = re.compile(r'(?=<div[^>]+data-entity-urn="urn:li:jobPosting:\d{6,15}")', re.I)
URN_RE = re.compile(r'data-entity-urn="urn:li:jobPosting:(\d{6,15})"', re.I)
TITLE_RE = re.compile(r'class="[^"]*base-search-card__title[^"]*"[^>]*>(.*?)</h3', re.S | re.I)
SUBTITLE_RE = re.compile(r'class="[^"]*base-search-card__subtitle[^"]*"[^>]*>(.*?)</h4', re.S | re.I)
LOC_RE = re.compile(r'class="[^"]*job-search-card__location[^"]*"[^>]*>(.*?)</span', re.S | re.I)
TIME_RE = re.compile(r'<time[^>]*datetime="([^"]*)"[^>]*>(.*?)</time>', re.S | re.I)
TAG_STRIP_RE = re.compile(r"<[^>]+>", re.S)

DESC_MARKUP_RE = re.compile(
    r'class="[^"]*(?:show-more-less-html__markup|description__text)[^"]*"[^>]*>(.*?)</div>',
    re.S | re.I,
)
CRITERIA_PAIR_RE = re.compile(
    r'description__job-criteria-subheader[^>]*>\s*([^<]+?)\s*</h3>\s*<span[^>]*>\s*([^<]+?)\s*</span>',
    re.S | re.I,
)


def clean_text(raw: str) -> str:
    no_tags = TAG_STRIP_RE.sub(" ", raw)
    unescaped = html.unescape(no_tags)
    return " ".join(unescaped.split()).strip()


def clean_multiline_html(raw: str) -> str:
    with_bullets = re.sub(r"(?i)<li[^>]*>", "\n- ", raw)
    with_breaks = re.sub(r"(?i)</?(?:p|div|br|h[1-6]|ul|ol|section)[^>]*>", "\n", with_bullets)
    no_tags = TAG_STRIP_RE.sub(" ", with_breaks)
    unescaped = html.unescape(no_tags)
    lines = [" ".join(line.split()).strip() for line in unescaped.splitlines()]
    compact: list[str] = []
    for line in lines:
        if line and (not compact or compact[-1] != line):
            compact.append(line)
    return "\n".join(compact[:40]).strip()


def infer_work_mode(title: str, location: str, f_wt: str) -> str:
    if f_wt == "2":
        return "Remote"
    if f_wt == "3":
        return "Hybrid"
    if f_wt == "1":
        return "On-site"
    combined = f"{title} {location}".lower()
    if "remote" in combined:
        return "Remote"
    if "hybrid" in combined:
        return "Hybrid"
    return "Hybrid / On-site"


def parse_search_html(
    raw_html: str,
    easy_apply_batch: bool,
    f_wt: str,
    category_tag: str,
) -> list[dict]:
    items: list[dict] = []
    seen_local: set[str] = set()
    for chunk in CARD_SPLIT_RE.split(raw_html):
        urn_m = URN_RE.search(chunk)
        if not urn_m:
            continue
        job_id = urn_m.group(1).strip()
        if not job_id.isdigit() or len(job_id) < 7 or job_id in seen_local:
            continue
        seen_local.add(job_id)

        card_slice = chunk[:4500]
        t_m = TITLE_RE.search(card_slice)
        c_m = SUBTITLE_RE.search(card_slice)
        l_m = LOC_RE.search(card_slice)
        tm_m = TIME_RE.search(card_slice)

        title = clean_text(t_m.group(1)) if t_m else ""
        company = clean_text(c_m.group(1)) if c_m else ""
        location = clean_text(l_m.group(1)) if l_m else ""
        posted_iso = tm_m.group(1).strip() if tm_m else ""
        posted_at = clean_text(tm_m.group(2)) if tm_m else "Recently posted"

        if not title or not company or "***" in title or "***" in company:
            continue

        items.append(
            {
                "job_id": job_id,
                "job_title": title,
                "company_name": company,
                "location": location or "United Kingdom",
                "work_mode": infer_work_mode(title, location, f_wt),
                "posted_at": posted_at or "Recently posted",
                "posted_iso": posted_iso,
                "job_url": f"https://www.linkedin.com/jobs/view/{job_id}",
                "easy_apply": bool(easy_apply_batch),
                "categories": [category_tag],
                "seniority": "",
                "description": "",
            }
        )
    return items


def fetch_url(url: str) -> tuple[int, str]:
    req = urllib.request.Request(url, headers=HEADERS)
    try:
        with urllib.request.urlopen(req, timeout=14) as resp:
            return resp.status, resp.read().decode("utf-8", errors="ignore")
    except urllib.error.HTTPError as err:
        return err.code, ""
    except Exception:
        return 0, ""


def select_round_robin_uncached(jobs: list[dict], max_count: int) -> list[dict]:
    """Select uncached jobs evenly across category buckets so all professions get full JDs."""
    buckets: dict[str, list[dict]] = {}
    for job in jobs:
        if (job.get("description") or "").strip():
            continue
        primary_cat = (job.get("categories") or ["general"])[0]
        buckets.setdefault(primary_cat, []).append(job)

    selected: list[dict] = []
    seen_ids: set[str] = set()
    cat_keys = list(buckets.keys())
    depth = 0
    while len(selected) < max_count and cat_keys:
        progressed = False
        for key in cat_keys:
            bucket = buckets[key]
            if depth < len(bucket):
                progressed = True
                candidate = bucket[depth]
                if candidate["job_id"] not in seen_ids:
                    seen_ids.add(candidate["job_id"])
                    selected.append(candidate)
                    if len(selected) >= max_count:
                        break
        if not progressed:
            break
        depth += 1
    return selected


def enrich_job_descriptions(jobs: list[dict], max_details: int) -> int:
    if max_details <= 0:
        return 0
    targets = select_round_robin_uncached(jobs, max_details)
    if not targets:
        print("All indexed postings already have full descriptions cached!", flush=True)
        return 0

    print(
        f"Enriching full job descriptions for up to {len(targets)} postings across categories...",
        flush=True,
    )
    enriched_count = 0
    consecutive_429 = 0

    for idx, job in enumerate(targets):
        if idx > 0:
            time.sleep(2.1)

        jid = job["job_id"]
        detail_url = f"https://www.linkedin.com/jobs-guest/jobs/api/jobPosting/{jid}"
        status, d_html = fetch_url(detail_url)

        if status == 429:
            time.sleep(5.0)
            status, d_html = fetch_url(detail_url)

        if status == 429:
            consecutive_429 += 1
            if consecutive_429 >= 4:
                print(
                    f"  [detail {idx + 1}/{len(targets)}] 4 consecutive 429s; stopping detail enrichment politely.",
                    flush=True,
                )
                break
            time.sleep(4.0)
            continue

        consecutive_429 = 0
        if status != 200 or not d_html:
            continue

        d_m = DESC_MARKUP_RE.search(d_html)
        if d_m:
            desc = clean_multiline_html(d_m.group(1))
            if len(desc) >= 60:
                job["description"] = desc[:2600]
                enriched_count += 1

        lower_html = d_html.lower()
        if "easy apply" in lower_html or "onsiteapply" in lower_html:
            job["easy_apply"] = True

        for cm in CRITERIA_PAIR_RE.finditer(d_html):
            label = clean_text(cm.group(1)).lower()
            val = clean_text(cm.group(2))
            if "seniority" in label and val:
                job["seniority"] = val

        if enriched_count > 0 and enriched_count % 15 == 0:
            print(f"  Enriched {enriched_count}/{len(targets)} full LinkedIn JDs so far...", flush=True)

    print(f"Successfully enriched {enriched_count} new full LinkedIn job descriptions.", flush=True)
    return enriched_count


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--enrich-only", action="store_true", help="Only enrich uncached descriptions in existing feed")
    parser.add_argument("--max-details", type=int, default=90, help="Max uncached job descriptions to fetch this run")
    args = parser.parse_args()

    existing_by_id: dict[str, dict] = {}
    if PUBLIC_FEED_PATH.exists():
        try:
            prev = json.loads(PUBLIC_FEED_PATH.read_text(encoding="utf-8"))
            for item in prev.get("jobs", []):
                jid = str(item.get("job_id", "")).strip()
                if jid.isdigit() and len(jid) >= 7:
                    existing_by_id[jid] = item
        except Exception:
            pass

    jobs_by_id: dict[str, dict] = {}

    if args.enrich_only and existing_by_id:
        jobs_by_id = dict(existing_by_id)
        print(f"Loaded {len(jobs_by_id)} existing verified postings for full-JD enrichment.", flush=True)
    else:
        consecutive_429 = 0
        print(f"Fetching {len(SEARCH_BATCHES)} polite 60-card LinkedIn search pages...", flush=True)
        for idx, (kw, loc, easy_only, f_wt, cat_tag) in enumerate(SEARCH_BATCHES):
            if idx > 0:
                time.sleep(8.5)

            params: dict[str, str] = {
                "keywords": kw,
                "location": loc,
                "f_TPR": "r604800",
            }
            if easy_only:
                params["f_AL"] = "true"
            if f_wt:
                params["f_WT"] = f_wt

            url = "https://www.linkedin.com/jobs/search/?" + urllib.parse.urlencode(params)
            status, body = fetch_url(url)

            if status == 429:
                print(
                    f"  [page {idx + 1}/{len(SEARCH_BATCHES)}] HTTP 429 ({kw}); cooling down 10s for 1 polite retry...",
                    flush=True,
                )
                time.sleep(10.5)
                status, body = fetch_url(url)

            if status == 429:
                consecutive_429 += 1
                print(f"  [page {idx + 1}/{len(SEARCH_BATCHES)}] Still HTTP 429 ({kw}); skipping.", flush=True)
                if consecutive_429 >= 3:
                    print("  3 consecutive 429 batches; stopping further search requests politely.", flush=True)
                    break
                time.sleep(9.0)
                continue

            consecutive_429 = 0
            if status != 200 or not body:
                print(f"  [page {idx + 1}/{len(SEARCH_BATCHES)}] HTTP {status} ({kw}); skipping.", flush=True)
                continue

            parsed = parse_search_html(body, easy_only, f_wt, cat_tag)
            print(f"  [page {idx + 1}/{len(SEARCH_BATCHES)}] {kw} ({loc}) -> {len(parsed)} real postings", flush=True)
            for card in parsed:
                jid = card["job_id"]
                if jid in jobs_by_id:
                    existing = jobs_by_id[jid]
                    existing["easy_apply"] = existing["easy_apply"] or card["easy_apply"]
                    if cat_tag not in existing["categories"]:
                        existing["categories"].append(cat_tag)
                    if card["work_mode"] in ("Remote", "Hybrid") and existing["work_mode"] == "Hybrid / On-site":
                        existing["work_mode"] = card["work_mode"]
                else:
                    prev_cached = existing_by_id.get(jid)
                    if prev_cached and prev_cached.get("description"):
                        card["description"] = prev_cached["description"]
                        card["seniority"] = prev_cached.get("seniority", "")
                    jobs_by_id[jid] = card

        # Merge recent previously indexed verified jobs (up to 10 days old)
        today = dt.date.today()
        for jid, prev_item in existing_by_id.items():
            if jid not in jobs_by_id:
                if "***" in prev_item.get("job_title", "") or "***" in prev_item.get("company_name", ""):
                    continue
                iso_str = prev_item.get("posted_iso", "")
                try:
                    if iso_str:
                        p_date = dt.date.fromisoformat(iso_str[:10])
                        if (today - p_date).days > 10:
                            continue
                except Exception:
                    pass
                jobs_by_id[jid] = prev_item

    verified_jobs: list[dict] = []
    for item in jobs_by_id.values():
        jid = str(item.get("job_id", "")).strip()
        if not jid.isdigit() or len(jid) < 7:
            continue
        item["job_url"] = f"https://www.linkedin.com/jobs/view/{jid}"
        verified_jobs.append(item)

    if not verified_jobs:
        print("ERROR: 0 LinkedIn jobs available.", file=sys.stderr)
        return 1 if not PUBLIC_FEED_PATH.exists() else 0

    # Enrich uncached full job descriptions across all categories
    enrich_job_descriptions(verified_jobs, args.max_details)

    # Sort so postings with full descriptions come first inside the feed while preserving category variety
    total_with_desc = sum(1 for j in verified_jobs if (j.get("description") or "").strip())

    payload = {
        "generated_at": dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "total_jobs": len(verified_jobs),
        "full_descriptions_count": total_with_desc,
        "jobs": verified_jobs,
    }

    PUBLIC_FEED_PATH.parent.mkdir(parents=True, exist_ok=True)
    PUBLIC_FEED_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        f"Wrote {len(verified_jobs)} verified LinkedIn postings ({total_with_desc} with full JDs) -> {PUBLIC_FEED_PATH}",
        flush=True,
    )

    if TS_SEED_PATH.parent.exists():
        # Prefer full-JD items in the 100-item offline seed
        rich_first = sorted(verified_jobs, key=lambda x: 0 if (x.get("description") or "").strip() else 1)
        seed_step = max(1, len(rich_first) // 100)
        seed_jobs = []
        for item in rich_first[::seed_step][:100]:
            seed_jobs.append(
                {
                    "job_id": item["job_id"],
                    "job_title": item["job_title"],
                    "company_name": item["company_name"],
                    "location": item["location"],
                    "work_mode": item["work_mode"],
                    "posted_at": item["posted_at"],
                    "posted_iso": item.get("posted_iso", ""),
                    "job_url": item["job_url"],
                    "easy_apply": item["easy_apply"],
                    "categories": item.get("categories", []),
                    "seniority": item.get("seniority", ""),
                    "description": (item.get("description") or "")[:1400],
                }
            )

        ts_code = (
            "// Auto-generated by scripts/fetch_linkedin_feed.py — 100% real verified LinkedIn job postings.\n"
            "export interface IndexedLinkedInJob {\n"
            "  job_id: string\n"
            "  job_title: string\n"
            "  company_name: string\n"
            "  location: string\n"
            "  work_mode: string\n"
            "  posted_at: string\n"
            "  posted_iso?: string\n"
            "  job_url: string\n"
            "  easy_apply: boolean\n"
            "  categories: string[]\n"
            "  seniority?: string\n"
            "  description?: string\n"
            "}\n\n"
            f"export const LINKEDIN_LIVE_SEED_GENERATED_AT = {json.dumps(payload['generated_at'])}\n\n"
            f"export const LINKEDIN_LIVE_SEED: IndexedLinkedInJob[] = {json.dumps(seed_jobs, ensure_ascii=False, indent=2)}\n"
        )
        TS_SEED_PATH.write_text(ts_code, encoding="utf-8")
        print(f"Wrote {len(seed_jobs)} seed postings -> {TS_SEED_PATH}", flush=True)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
