"""Read public Naukrigulf search results."""

import re
from datetime import datetime, timedelta
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup


ORIGIN = "https://www.naukrigulf.com"
LOCATIONS = {"united-arab-emirates": "uae", "ksa": "saudi-arabia", "saudi": "saudi-arabia"}
REMOTE = re.compile(r"\b(remote|work from home|fully distributed)\b", re.I)


def search_url(keyword, location, remote_only=False):
    """Build the same search link for the worker and the browser.

    A location of "Remote" adds remote work to the search without naming a city.
    """
    def slug(value):
        """Turn words like 'Abu Dhabi' into 'abu-dhabi' for the URL."""
        return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")

    role = slug(keyword)
    place = slug(location)
    if not role or not place:
        raise ValueError("Use an English keyword and location for Naukrigulf.")
    if (remote_only or place == "remote") and "remote" not in role.split("-"):
        role = "remote-" + role
    suffix = "" if place in {"remote", "worldwide", "gulf", "gcc", "anywhere"} else "-in-" + LOCATIONS.get(place, place)
    return f"{ORIGIN}/{role}-jobs{suffix}"


def posted_date(text, now):
    """Read dates like 'yesterday' or '30 Dec', or return None if unclear.

    If a missing year puts the date more than a day ahead, use last year.
    """
    relative = re.search(r"\b(\d+)\+?\s+(day|hour|minute)s?\s+ago\b", text, re.I)
    if relative:
        return now - timedelta(**{relative[2].lower() + "s": int(relative[1])})
    if re.search(r"\btoday\b|just now", text, re.I):
        return now
    if re.search(r"\byesterday\b", text, re.I):
        return now - timedelta(days=1)
    match = re.search(r"\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b(?:\s+(\d{4}))?", text, re.I)
    if match:
        year = int(match[3] or now.year)
        try:
            date = datetime.strptime(f"{match[1]} {match[2]} {year}", "%d %b %Y")
            if not match[3] and date > now + timedelta(days=1):
                date = date.replace(year=year - 1)
            return date
        except ValueError:
            return None


def portal_path(href):
    """Keep the path of a Naukrigulf link and ignore links to other sites."""
    parts = urlsplit(urljoin(ORIGIN, href))
    if parts.netloc.lower() in {"www.naukrigulf.com", "naukrigulf.com"} and parts.scheme in {"https", "http"}:
        return parts.path.rstrip("/")
    return ""


def parse_page(html, now):
    """Read job cards and keep one listing per Naukrigulf job ID.

    Return an empty dictionary when the page says there are no matches.
    Raise an error if the page has neither readable jobs nor a no-results message.
    """
    soup = BeautifulSoup(html, "html.parser")
    jobs = {}
    for link in soup.select('a[href*="-jid-"]'):
        path = portal_path(link["href"])
        match = re.search(r"-jid-(\d+)$", path)
        if not match or match[1] in jobs or len(path) + len(ORIGIN) > 1024:
            continue
        labels = list(link.stripped_strings)
        if not labels:
            continue
        card = link
        for parent in link.parents:
            if parent.name in {"body", "html"} or len(parent.select('a[href*="-jid-"]', limit=2)) > 1:
                break
            card = parent
        heading = link.select_one("h2, h3, .job-title")
        title = heading.get_text(" ", strip=True) if heading else labels[0]
        employer = card.select_one(".company-name, .org-name, [itemprop='hiringOrganization']")
        company = employer.get_text(" ", strip=True) if employer else " ".join(labels[1:])
        location = card.select_one(".location, .loc, [itemprop='jobLocation']")
        details = [item.get_text(" ", strip=True) for item in card.select("li")]
        place = location.get_text(" ", strip=True) if location else next(
            (item for item in details if " - " in item and not re.search(r"\byears?\b", item, re.I)), None
        )
        summary = card.select_one(".description, .job-description, .job-desc, .desc, [itemprop='description']")
        description = summary.get_text(" ", strip=True) if summary else max(
            (item.get_text(" ", strip=True) for item in card.select("p") if link not in item.parents),
            key=len, default=""
        )
        text = card.get_text(" ", strip=True)
        jobs[match[1]] = {
            "portal": "naukrigulf", "url": ORIGIN + path, "status": "new",
            "title": title[:255], "company": (company or "Unknown")[:255],
            "location": place[:255] if place else None, "description": description,
            "remote": bool(REMOTE.search(text)), "posted_at": posted_date(text, now),
        }
    if not jobs and not re.search(r"\b(?:no (?:matching )?(?:jobs|results)|0 jobs|jobs? not found)\b", soup.get_text(" ", strip=True), re.I):
        raise ValueError("Naukrigulf returned an unreadable search page. Open the search in your browser.")
    return jobs


async def search(fetch, keyword, location, remote_only, max_results, posted_within_days):
    """Search one page and stop once enough eligible jobs have been found.

    Pass older listings to the search agent so it can count them as excluded.
    Jobs with an unknown posting date count toward the limit.
    """
    url = search_url(keyword, location, remote_only)
    html = await fetch(url)
    if not html:
        return []
    now = datetime.utcnow()
    jobs = parse_page(html, now)
    cutoff = now - timedelta(days=posted_within_days)
    selected = []
    eligible = 0
    for job in jobs.values():
        if (remote_only or location.lower().strip() == "remote") and not job["remote"]:
            continue
        selected.append(job)
        if not job["posted_at"] or job["posted_at"] >= cutoff:
            eligible += 1
        if eligible >= max_results:
            break
    return selected
