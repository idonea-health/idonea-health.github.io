# Visitor goals behind the agent tools

Scope: the public marketing pages only. No sign-in, no product, no patient data.

1. **Understand Kylo** (any page, not signed in). "What does Kylo do?" -> `ask_site`. Variation: a topic
   the site does not cover (price) returns an empty result with a pointer to a demo call; nothing is invented.
2. **Check how patient data is handled** (security or procurement reader). "Do you sell data or train AI on
   it?" -> `get_data_promises`. Variation: asks about certifications -> `ask_site` finds the site's own answer.
3. **Find the page for my kind of organization.** "Show me what you offer CROs." -> `open_page`. Variation:
   a page that does not exist -> error listing the real choices.
4. **Talk to Kylo.** "I'd like a demo." -> `start_demo_booking` opens the booking page; the visitor picks the
   time themselves in the calendar. The tool never books, emails or submits anything.

Nothing is reported to any outside service (see `webmcp/entry.js`). After any wording change on the pages,
run `python3 scripts/build_webmcp_index.py`.
