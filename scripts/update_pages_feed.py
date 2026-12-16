#!/usr/bin/env python3
"""Fetch real, verified public LinkedIn job postings + full job descriptions into linkedin-live-feed.json.

Uses only Python 3 stdlib so it runs identically locally and in GitHub Actions
without external dependencies.
1. Queries LinkedIn's public 60-card guest search page across 12 major career tracks.
2. Politely enriches postings via jobs-guest/jobs/api/jobPosting/{job_id} in round-robin
   order, capturing the canonical topcard__title, company, location, salary, employment_type,
   seniority, easy_apply status, and full unscrolled job description.
3. Reconciles search-card titles, work modes, salaries (+ Bonus / OTE), and employment types
   against full job descriptions so search-card taxonomy overrides (e.g. "Account Manager" vs
   actual "Senior Account Executive") and vague "Hybrid / On-site" guesses are eliminated.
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
PUBLIC_FEED_PATH = (
    ROOT_DIR / "frontend" / "public" / "linkedin-live-feed.json"
    if (ROOT_DIR / "frontend" / "public").exists()
    else ROOT_DIR / "linkedin-live-feed.json"
)
TS_SEED_PATH = ROOT_DIR / "frontend" / "src" / "api" / "linkedinLiveSeed.ts"

HEADERS = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept-Language": "en-GB,en-US;q=0.9,en;q=0.8",
}

SEARCH_BATCHES: list[tuple[str, str, bool, str, str, str]] = [
    ("Software Engineer Full Stack", "London, England, United Kingdom", True, "", "90009496", "software engineer developer full stack backend frontend london typescript python java c# rust"),
    ("Account Manager Customer Success Sales", "London, England, United Kingdom", True, "", "90009496", "account manager key account manager customer success business development sales commercial london"),
    ("Product Manager Business Analyst Project Manager", "London, England, United Kingdom", True, "", "90009496", "product manager product owner business analyst project manager programme delivery london"),
    ("Data Engineer Data Analyst AI", "London, England, United Kingdom", True, "", "90009496", "data engineer data scientist data analyst ai machine learning python sql bi london"),
    ("Finance Analyst Operations Commercial Manager", "London, England, United Kingdom", True, "", "90009496", "financial analyst finance manager accountant operations commercial supply chain london"),
    ("Software Engineer", "United Kingdom", False, "2", "101165590", "software engineer developer remote uk typescript react python rust golang"),
    ("DevOps Cloud Cyber Security Engineer", "United Kingdom", True, "", "101165590", "devops cloud platform aws azure kubernetes terraform cyber security it infrastructure"),
    ("Product Manager Business Analyst", "United Kingdom", True, "", "101165590", "product manager product owner business analyst agile saas roadmap"),
    ("Project Manager Programme Manager", "United Kingdom", True, "", "101165590", "project manager programme manager delivery manager prince2 pmp PMO"),
    ("Finance Analyst Accountant Consultant", "United Kingdom", True, "", "101165590", "financial analyst finance manager accountant audit tax consultant strategy risk compliance"),
    ("Operations Supply Chain Manager", "United Kingdom", True, "", "101165590", "operations manager supply chain logistics procurement commercial business operations"),
    ("Marketing Sales Account Manager", "United Kingdom", True, "", "101165590", "marketing digital growth sales account manager account executive business development customer success"),
    ("HR Talent Legal Product Designer", "United Kingdom", True, "", "101165590", "hr human resources people talent recruiter legal counsel product designer ux ui"),
    ("Mechanical Electrical Civil Engineer", "United Kingdom", True, "", "101165590", "mechanical electrical civil structural manufacturing cad hardware engineer"),
]

NON_UK_FOREIGN_LOC_RE = re.compile(
    r"(?:,\s*(?:AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY)\b)"
    r"|\b(?:united\s+states|u\.s\.a\.?|usa|new\s+york|nyc|san\s+francisco|bay\s+area|silicon\s+valley|los\s+angeles|seattle|bellevue|chicago|itasca|boston|waltham|austin|dallas|houston|atlanta|tampa|miami|denver|washington,?\s*dc|lehi|dayton|redlands|redwood\s+city|sunnyvale|berkeley|california|texas|illinois|florida|massachusetts|ohio|utah|new\s+london|london,?\s*(?:on|ontario|canada|ky|oh)|france|paris|lyon|bordeaux|marseille|canada|toronto|vancouver|germany|berlin|munich|spain|madrid|barcelona|italy|milan|rome|netherlands|amsterdam|australia|sydney|india|bangalore|singapore)\b",
    re.I,
)
EXPLICIT_UK_LOC_RE = re.compile(
    r"\b(?:united\s+kingdom|\buk\b|england|scotland|wales|northern\s+ireland|london|manchester|birmingham|bristol|leeds|edinburgh|glasgow|cambridge|oxford|reading|belfast|cardiff|newcastle|nottingham|sheffield|liverpool|southampton|brighton|milton\s+keynes|bath|coventry|leicester|watford|slough|guildford|croydon|cheltenham|gloucester|swindon|york|exeter|plymouth|bournemouth|portsmouth|derby|northampton|peterborough|norwich|ipswich|hull|preston|aberdeen|dundee|swansea|newport|warrington|chester|st\s+albans|maidenhead|bracknell|woking|crawley|chelmsford|luton)\b",
    re.I,
)


def is_foreign_non_uk_posting(location: str, title: str = "", desc: str = "") -> bool:
    loc = (location or "").strip()
    if NON_UK_FOREIGN_LOC_RE.search(loc):
        # Reject even if a lookalike town name like "London, KY" or "Cambridge, MA" appeared
        if not re.search(r"\b(?:united\s+kingdom|england|scotland|wales|northern\s+ireland)\b", loc, re.I):
            return True
    combined = f"{title}\n{(desc or '')[:1200]}"
    if re.search(r"\b(?:remote,?\s*us\s+only|us\s+only|nous\s+recherchons|poste\s+bas[ée])\b", combined, re.I):
        return True
    return not bool(EXPLICIT_UK_LOC_RE.search(loc))

CARD_SPLIT_RE = re.compile(r'(?=<div[^>]+data-entity-urn="urn:li:jobPosting:\d{6,15}")', re.I)
URN_RE = re.compile(r'data-entity-urn="urn:li:jobPosting:(\d{6,15})"', re.I)
TITLE_RE = re.compile(r'class="[^"]*base-search-card__title[^"]*"[^>]*>(.*?)</h3', re.S | re.I)
SUBTITLE_RE = re.compile(r'class="[^"]*base-search-card__subtitle[^"]*"[^>]*>(.*?)</h4', re.S | re.I)
LOC_RE = re.compile(r'class="[^"]*job-search-card__location[^"]*"[^>]*>(.*?)</span', re.S | re.I)
TIME_RE = re.compile(r'<time[^>]*datetime="([^"]*)"[^>]*>(.*?)</time>', re.S | re.I)
TAG_STRIP_RE = re.compile(r"<[^>]+>", re.S)

TOPCARD_TITLE_RE = re.compile(r'class="[^"]*topcard__title[^"]*"[^>]*>(.*?)</h[123]>', re.S | re.I)
TOPCARD_ORG_RE = re.compile(r'class="[^"]*topcard__org-name-link[^"]*"[^>]*>(.*?)</a>', re.S | re.I)
TOPCARD_LOC_RE = re.compile(r'class="[^"]*topcard__flavor--bullet[^"]*"[^>]*>(.*?)</span>', re.S | re.I)
SALARY_BLOCK_RE = re.compile(r'class="[^"]*(?:compensation__salary|salary)[^"]*"[^>]*>(.*?)</(?:div|span)>', re.S | re.I)
APPLY_URL_CODE_RE = re.compile(r'<code[^>]*id="applyUrl"[^>]*>(.*?)</code>', re.S | re.I)

DESC_MARKUP_RE = re.compile(
    r'class="[^"]*(?:show-more-less-html__markup|description__text)[^"]*"[^>]*>(.*?)</div>',
    re.S | re.I,
)
CRITERIA_PAIR_RE = re.compile(
    r'description__job-criteria-subheader[^>]*>\s*([^<]+?)\s*</h3>\s*<span[^>]*>\s*([^<]+?)\s*</span>',
    re.S | re.I,
)

ROLE_NOUNS = {
    "executive", "manager", "engineer", "developer", "analyst", "director", "consultant",
    "designer", "specialist", "lead", "architect", "officer", "coordinator", "administrator",
    "accountant", "controller", "associate", "head", "partner", "recruiter", "strategist",
    "owner", "scientist", "technician", "advisor", "counsel", "producer", "editor",
    "principal", "vp",
}

PILL_SALARY_RE = re.compile(
    r"\b\d{2,3}(?:[.,]\d+)?\s*[kK]?\s*(?:GBP|USD|EUR|CAD|AUD)\s*/?\s*(?:yr|year|hr|hour|mo|month|day|pa|annum)"
    r"(?:\s*(?:[-–—]|\bto\b)\s*\d{2,3}(?:[.,]\d+)?\s*[kK]?\s*(?:GBP|USD|EUR|CAD|AUD)?\s*/?\s*(?:yr|year|hr|hour|mo|month|day|pa|annum)?)?"
    r"(?:\s*(?:\+|\band\b|\bplus\b|\bwith\b)\s*(?:uncapped\s+)?(?:bonus|ote|commission|equity|benefits))?\b",
    re.I,
)

SYMBOL_SALARY_RE = re.compile(
    r"(?:\b(?:up\s+to|circa|from)\s+)?[£$€]\s?\d{2,3}(?:,\d{3}|\.\d+)?\s*[kK]?"
    r"(?:\s*(?:[-–—]|\bto\b)\s*[£$€]?\s?\d{2,3}(?:,\d{3}|\.\d+)?\s*[kK]?)?"
    r"(?:\s*(?:per\s+(?:annum|year|day|hour|month)|p\.?a\.?|/yr|/day|/hr|/mo))?"
    r"(?:\s+base)?"
    r"(?:\s*(?:\+|\band\b|\bplus\b)\s*(?:uncapped\s+)?(?:\d+%\s*)?(?:bonus|ote|commission|equity|car\s+allowance))?",
    re.I,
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
    return "\n".join(compact[:45]).strip()


def clean_display_title(raw: str) -> str:
    t = re.sub(r"(?i)\s+with\s+verification$", "", (raw or "")).strip()
    t = " ".join(t.split())
    segments = re.split(r"\s+\|\s+|\s+[–—]\s+|\s+-\s+", t)
    if len(segments) > 1:
        kept = [segments[0].strip()]
        for seg in segments[1:]:
            s = seg.strip()
            if not s or re.search(
                r"(?i)[£$€]|up\s+to\s+\d|\b\d{2,3}k\b|\bbonus\b|\bote\b|\bhybrid\b|\bremote\b|\bon[- ]?site\b"
                r"|\belite\b|\bleading\b|\bglobal\s+phenomenon\b|\binvestment\s+bank\b"
                r"|\blondon\b|\bmanchester\b|\bbirmingham\b|\breading\b|\bbristol\b|\bleeds\b|\bnewcastle\b|\buk\b|!",
                s,
            ):
                break
            if len(" - ".join(kept)) + len(s) <= 54:
                kept.append(s)
            else:
                break
        t = " - ".join(kept)
    return re.sub(r"[|—–,-]+\s*$", "", t).strip()


def is_plausible_standalone_role_title(cand: str) -> bool:
    c = " ".join((cand or "").split()).strip()
    if len(c) < 4 or len(c) > 64:
        return False
    if c[0] in "•-*#" or c[-1] in ".:?!":
        return False
    if re.match(
        r"(?i)^(?:about|we\b|we're|we’re|our\b|join\b|reporting\s+to|department|who\s+we|what\s+we|what\s+you"
        r"|the\s+role|the\s+company|are\s+you|i'm|i’m|looking\s+for|at\s+|overview|summary|company|benefits"
        r"|responsibilities|requirements|key\s+responsibilities|location|salary|package|hybrid|remote)\b",
        c,
    ):
        return False
    words = c.split()
    if len(words) < 2 or len(words) > 8:
        return False
    tokens = set(re.findall(r"[a-z0-9+#.]+", c.lower()))
    return bool(tokens & ROLE_NOUNS)


def extract_salary(text: str) -> str:
    if not text:
        return ""
    pm = PILL_SALARY_RE.search(text)
    if pm:
        val = " ".join(pm.group(0).split())
        val = re.sub(r"(?i)\s+(?:and|plus)\s+(bonus|ote|commission|equity)", r" + \1", val)
        return val
    sm = SYMBOL_SALARY_RE.search(text)
    if sm:
        val = " ".join(sm.group(0).split())
        val = re.sub(r"(?i)^up\s+to\b", "Up to", val)
        val = re.sub(r"(?i)^circa\b", "Circa", val)
        val = re.sub(r"(?i)^from\b", "From", val)
        val = re.sub(
            r"(?i)\s+(?:and|plus)\s+((?:uncapped\s+)?(?:\d+%\s*)?(?:bonus|ote|commission|equity|car\s+allowance))",
            r" + \1",
            val,
        )
        val = re.sub(
            r"(?i)\+\s*(bonus|ote|commission|equity)\b",
            lambda m: "+ " + ("OTE" if m.group(1).upper() == "OTE" else m.group(1).capitalize()),
            val,
        )
        return val
    return ""


def extract_exact_work_mode(text: str, hint: str = "") -> str:
    clean_hint = (hint or "").strip()
    exact_hint = clean_hint if clean_hint in ("Remote", "Hybrid", "On-site") else ""
    sample = (text or "")[:2200]
    if re.search(r"(?i)\bhybrid\b", sample):
        return "Hybrid"
    if re.search(r"(?i)\b(?:100%\s*remote|fully\s*remote|remote[- ]first|work\s*from\s*home|remote)\b", sample) and not re.search(
        r"(?i)\b(?:not|no|non)[- ]remote\b", sample
    ):
        return "Remote"
    if re.search(r"(?i)\b(?:on[- ]site|onsite|office[- ]based|5\s*days?\s*in\s*(?:the\s*)?office|in[- ]office)\b", sample):
        return "On-site"
    return exact_hint


def extract_employment_type(text: str, hint: str = "") -> str:
    combined = f"{hint or ''}\n{(text or '')[:1800]}"
    if re.search(r"(?i)\bfull[- ]time\b", combined):
        return "Full-time"
    if re.search(r"(?i)\bpart[- ]time\b", combined):
        return "Part-time"
    if re.search(r"(?i)\b(?:contract|contractor|inside\s+ir35|outside\s+ir35|fixed[- ]term)\b", combined):
        return "Contract"
    if re.search(r"(?i)\b(?:temporary|temp)\b", combined):
        return "Temporary"
    if re.search(r"(?i)\binternship\b", combined):
        return "Internship"
    return ""


def reconcile_job_entry(item: dict) -> bool:
    """Reconciles search-card metadata against full description and returns True if updated."""
    orig_snapshot = (
        item.get("job_title"),
        item.get("work_mode"),
        item.get("salary_indication"),
        item.get("employment_type"),
    )
    raw_title = (item.get("job_title") or "").strip()
    raw_desc = (item.get("description") or "").strip()

    resolved_title = (item.get("detail_topcard_title") or "").strip()
    if resolved_title:
        resolved_title = clean_display_title(resolved_title)
    else:
        resolved_title = clean_display_title(raw_title)

    if raw_desc and not item.get("detail_topcard_title"):
        desc_lines = [" ".join(l.split()).strip() for l in raw_desc.splitlines() if l.strip()]
        explicit_title = ""
        for ln in desc_lines[:6]:
            m = re.match(r"(?i)^(?:job\s*title|role\s*title|position\s*title|role|position)\s*:\s*([^;|]+)", ln)
            if m:
                cand = clean_display_title(m.group(1))
                if is_plausible_standalone_role_title(cand):
                    explicit_title = cand
                    break
        if explicit_title:
            resolved_title = explicit_title
        elif desc_lines:
            l0_cand = clean_display_title(desc_lines[0])
            if is_plausible_standalone_role_title(l0_cand):
                l1 = desc_lines[1] if len(desc_lines) > 1 else ""
                l1_is_meta = bool(
                    "|" in l1
                    or re.search(r"(?i)\b(?:hybrid|remote|on[- ]?site|london|manchester|uk|full[- ]time|contract)\b", l1)
                    or re.search(r"(?i)[£$€]\s*\d|\b\d{2,3}k\b", l1)
                )
                body_open = " ".join(desc_lines[1:5]).lower()
                l0_low = l0_cand.lower()
                stripped_sen = re.sub(r"(?i)^(?:senior|junior|lead|principal|staff|associate|chief|head\s+of)\s+", "", l0_low).strip()
                prose_confirms = l0_low in body_open or (len(stripped_sen) >= 6 and stripped_sen in body_open)
                raw_toks = {t for t in re.findall(r"[a-z0-9+#]+", resolved_title.lower()) if len(t) >= 3}
                cand_toks = [t for t in re.findall(r"[a-z0-9+#]+", l0_low) if len(t) >= 3]
                shares_tok = any(t in raw_toks for t in cand_toks)
                if l1_is_meta or prose_confirms or shares_tok or not resolved_title:
                    resolved_title = l0_cand

    sal = (
        extract_salary(item.get("salary_indication") or "")
        or extract_salary(raw_desc)
        or extract_salary(raw_title)
        or (item.get("salary_indication") or "").strip()
    )
    mode = extract_exact_work_mode(f"{raw_desc}\n{raw_title}", item.get("work_mode") or "")
    emp_type = extract_employment_type(f"{raw_desc}\n{raw_title}", item.get("employment_type") or "")

    if resolved_title:
        item["job_title"] = resolved_title
    item["work_mode"] = mode
    if sal:
        item["salary_indication"] = sal
    if emp_type:
        item["employment_type"] = emp_type

    return (
        item.get("job_title"),
        item.get("work_mode"),
        item.get("salary_indication"),
        item.get("employment_type"),
    ) != orig_snapshot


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
    return ""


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

        raw_title = clean_text(t_m.group(1)) if t_m else ""
        company = clean_text(c_m.group(1)) if c_m else ""
        location = clean_text(l_m.group(1)) if l_m else ""
        posted_iso = tm_m.group(1).strip() if tm_m else ""
        posted_at = clean_text(tm_m.group(2)) if tm_m else "Recently posted"

        if not raw_title or not company or "***" in raw_title or "***" in company:
            continue

        entry = {
            "job_id": job_id,
            "job_title": raw_title,
            "company_name": company,
            "location": location or "United Kingdom",
            "work_mode": infer_work_mode(raw_title, location, f_wt),
            "salary_indication": extract_salary(raw_title),
            "employment_type": "",
            "posted_at": posted_at or "Recently posted",
            "posted_iso": posted_iso,
            "job_url": f"https://www.linkedin.com/jobs/view/{job_id}",
            "easy_apply": bool(easy_apply_batch),
            "categories": [category_tag],
            "seniority": "",
            "description": "",
        }
        reconcile_job_entry(entry)
        items.append(entry)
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
        f"Enriching full job descriptions & canonical topcard metadata for up to {len(targets)} postings...",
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
        if status == 404:
            job["_closed"] = True
            continue
        if status != 200 or not d_html:
            continue
        if re.search(r"No longer accepting applications|topcard__flavor--closed|closed-job", d_html, re.I):
            job["_closed"] = True
            continue

        # 1. Canonical Top-Card Title, Company, Location & Compensation from detail HTML
        tc_title_m = TOPCARD_TITLE_RE.search(d_html)
        if tc_title_m:
            tc_title = clean_text(tc_title_m.group(1))
            if tc_title and "***" not in tc_title:
                job["detail_topcard_title"] = tc_title
                job["job_title"] = clean_display_title(tc_title)

        tc_org_m = TOPCARD_ORG_RE.search(d_html)
        if tc_org_m:
            tc_org = clean_text(tc_org_m.group(1))
            if tc_org and "***" not in tc_org:
                job["company_name"] = tc_org

        tc_loc_m = TOPCARD_LOC_RE.search(d_html)
        if tc_loc_m:
            tc_loc = clean_text(tc_loc_m.group(1))
            if tc_loc and "applicant" not in tc_loc.lower():
                job["location"] = tc_loc

        sal_m = SALARY_BLOCK_RE.search(d_html)
        if sal_m:
            sal_txt = clean_text(sal_m.group(1))
            if sal_txt:
                job["salary_indication"] = sal_txt

        # 2. Full Job Description Markup
        d_m = DESC_MARKUP_RE.search(d_html)
        if d_m:
            desc = clean_multiline_html(d_m.group(1))
            if len(desc) >= 60:
                job["description"] = desc[:3000]
                enriched_count += 1

        # 3. Accurate Easy Apply vs External Apply detection
        apply_code_m = APPLY_URL_CODE_RE.search(d_html)
        if apply_code_m:
            code_val = apply_code_m.group(1).lower()
            if "http" in code_val and "linkedin.com/signup" not in code_val and "linkedin.com/login" not in code_val:
                job["easy_apply"] = False
            elif "linkedin.com/signup" in code_val:
                job["easy_apply"] = True
        else:
            lower_html = d_html.lower()
            if "easy apply" in lower_html or "onsiteapply" in lower_html:
                job["easy_apply"] = True

        # 4. Structured Job Criteria (Seniority level, Employment type)
        for cm in CRITERIA_PAIR_RE.finditer(d_html):
            label = clean_text(cm.group(1)).lower()
            val = clean_text(cm.group(2))
            if "seniority" in label and val:
                job["seniority"] = val
            elif "employment type" in label and val:
                job["employment_type"] = val

        reconcile_job_entry(job)

        if enriched_count > 0 and enriched_count % 15 == 0:
            print(f"  Enriched {enriched_count}/{len(targets)} full LinkedIn JDs so far...", flush=True)

    print(f"Successfully enriched {enriched_count} new full LinkedIn job descriptions.", flush=True)
    return enriched_count


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reconcile-only", action="store_true", help="Reconcile cached titles, work modes, salaries & employment types offline without network calls")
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

    if (args.reconcile_only or args.enrich_only) and existing_by_id:
        jobs_by_id = dict(existing_by_id)
        print(f"Loaded {len(jobs_by_id)} existing verified postings.", flush=True)
    else:
        consecutive_429 = 0
        print(f"Fetching {len(SEARCH_BATCHES)} polite 60-card LinkedIn search pages...", flush=True)
        for idx, (kw, loc, easy_only, f_wt, geo_id, cat_tag) in enumerate(SEARCH_BATCHES):
            if idx > 0:
                time.sleep(8.5)

            params: dict[str, str] = {
                "keywords": kw,
                "location": loc,
                "f_TPR": "r604800",
            }
            if geo_id:
                params["geoId"] = geo_id
                if geo_id == "90009496":
                    params["distance"] = "25"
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
                if is_foreign_non_uk_posting(card.get("location", ""), card.get("job_title", "")):
                    continue
                jid = card["job_id"]
                if jid in jobs_by_id:
                    existing = jobs_by_id[jid]
                    existing["easy_apply"] = existing["easy_apply"] or card["easy_apply"]
                    if cat_tag not in existing["categories"]:
                        existing["categories"].append(cat_tag)
                    if card["work_mode"] in ("Remote", "Hybrid") and not existing.get("work_mode"):
                        existing["work_mode"] = card["work_mode"]
                else:
                    prev_cached = existing_by_id.get(jid)
                    if prev_cached and prev_cached.get("description"):
                        card["description"] = prev_cached["description"]
                        card["seniority"] = prev_cached.get("seniority", "")
                        card["employment_type"] = prev_cached.get("employment_type", "")
                        card["salary_indication"] = prev_cached.get("salary_indication", "") or card.get("salary_indication", "")
                        if prev_cached.get("detail_topcard_title"):
                            card["detail_topcard_title"] = prev_cached["detail_topcard_title"]
                    reconcile_job_entry(card)
                    jobs_by_id[jid] = card

        today = dt.date.today()
        for jid, prev_item in existing_by_id.items():
            if jid not in jobs_by_id:
                if "***" in prev_item.get("job_title", "") or "***" in prev_item.get("company_name", ""):
                    continue
                if is_foreign_non_uk_posting(
                    prev_item.get("location", ""),
                    prev_item.get("job_title", ""),
                    prev_item.get("description", ""),
                ):
                    continue
                iso_str = prev_item.get("posted_iso", "")
                try:
                    if iso_str:
                        p_date = dt.date.fromisoformat(iso_str[:10])
                        if (today - p_date).days > 8:
                            continue
                except Exception:
                    pass
                reconcile_job_entry(prev_item)
                jobs_by_id[jid] = prev_item

    verified_jobs: list[dict] = []
    reconciled_updates = 0
    purged_foreign = 0
    for item in jobs_by_id.values():
        jid = str(item.get("job_id", "")).strip()
        if not jid.isdigit() or len(jid) < 7:
            continue
        if is_foreign_non_uk_posting(
            item.get("location", ""),
            item.get("job_title", ""),
            item.get("description", ""),
        ):
            purged_foreign += 1
            continue
        item["job_url"] = f"https://www.linkedin.com/jobs/view/{jid}"
        if reconcile_job_entry(item):
            reconciled_updates += 1
        verified_jobs.append(item)

    print(
        f"Reconciled metadata across {len(verified_jobs)} UK postings ({reconciled_updates} updated, {purged_foreign} non-UK foreign postings purged).",
        flush=True,
    )

    if not verified_jobs:
        print("ERROR: 0 LinkedIn jobs available.", file=sys.stderr)
        return 1 if not PUBLIC_FEED_PATH.exists() else 0

    if not args.reconcile_only:
        enrich_job_descriptions(verified_jobs, args.max_details)
        verified_jobs = [j for j in verified_jobs if not j.get("_closed")]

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
                    "work_mode": item.get("work_mode", ""),
                    "salary_indication": item.get("salary_indication", ""),
                    "employment_type": item.get("employment_type", ""),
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
            "  salary_indication?: string\n"
            "  employment_type?: string\n"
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
