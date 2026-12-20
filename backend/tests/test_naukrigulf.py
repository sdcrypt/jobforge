import unittest
from datetime import datetime
from unittest.mock import AsyncMock, patch

from agents.naukrigulf import parse_page, search_url
from agents.search import SearchAgent
from api.routes.search_config import SearchConfigCreate


def card(identifier, title, date):
    return f"""<article>
    <a href="/developer-jid-{identifier}?source=search"><h2>{title}</h2><p>Example</p></a>
    <ul><li>5 - 8 Years</li><li>Dubai - United Arab Emirates</li></ul>
    <p>Build Python services on AWS.</p><span>Easy Apply {date}</span></article>"""


class NaukrigulfTests(unittest.IsolatedAsyncioTestCase):
    def test_search_links(self):
        config = SearchConfigCreate(keywords=["Python"], portals=["naukrigulf"])
        self.assertEqual(config.portals, ["naukrigulf"])
        self.assertEqual(search_url("Python", "Dubai"), "https://www.naukrigulf.com/python-jobs-in-dubai")
        self.assertTrue(search_url("Cloud Engineer", "KSA", True).endswith("/remote-cloud-engineer-jobs-in-saudi-arabia"))
        self.assertTrue(search_url("Python", "Remote").endswith("/remote-python-jobs"))

    def test_listing_and_year_boundary(self):
        html = card(123, "Python Developer", "30 Dec")
        external = html.replace('href="/', 'href="https://example.com/')
        jobs = parse_page(html + html + external.replace("123", "456"), datetime(2027, 1, 2))
        self.assertEqual(list(jobs), ["123"])
        job = jobs["123"]
        self.assertEqual(job["posted_at"], datetime(2026, 12, 30))
        self.assertEqual(job["company"], "Example")
        self.assertEqual(job["url"], "https://www.naukrigulf.com/developer-jid-123")
        self.assertEqual(job["location"], "Dubai - United Arab Emirates")
        self.assertEqual(job["description"], "Build Python services on AWS.")

    async def test_pipeline_filters_and_limit(self):
        html = card(1, "Remote Python", "20 days ago") + card(2, "Python", "Today")
        html += card(3, "Remote Python", "Yesterday") + card(4, "Remote AWS", "Today")
        agent = SearchAgent()
        with patch.object(agent, "_fetch", AsyncMock(return_value=html)), patch("agents.base.BaseAgent.emit", AsyncMock()):
            jobs = await agent.run(["Python"], ["Dubai"], ["naukrigulf"], remote_only=True, max_results=1)
        self.assertEqual([job["url"] for job in jobs], ["https://www.naukrigulf.com/developer-jid-3"])
        self.assertEqual(agent.portal_reports["naukrigulf"]["searches"][0]["excluded_old"], 1)

    async def test_unreadable_response_reports_failure(self):
        agent = SearchAgent()
        with patch.object(agent, "_fetch", AsyncMock(return_value="<html>Loading...</html>")), patch("agents.base.BaseAgent.emit", AsyncMock()):
            await agent.run(["Python"], ["Dubai"], ["naukrigulf"])
        self.assertEqual(agent.portal_reports["naukrigulf"]["status"], "failed")
        self.assertEqual(parse_page("No matching jobs", datetime.utcnow()), {})
