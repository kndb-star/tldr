BEGIN;
CREATE SCHEMA tldr;
CREATE TABLE tldr.briefings (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    edition_date date NOT NULL UNIQUE,
    title text NOT NULL,
    coverage_note text,
    source_run_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE tldr.stories (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    briefing_id bigint NOT NULL REFERENCES tldr.briefings(id) ON DELETE CASCADE,
    display_order integer NOT NULL CHECK (display_order > 0),
    headline text NOT NULL,
    summary text NOT NULL,
    source_links jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(source_links) = 'array'),
    action_note text,
    image_url text,
    image_alt text,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (briefing_id, display_order),
    CHECK (image_url IS NOT NULL OR image_alt IS NULL)
);
ALTER TABLE tldr.briefings ENABLE ROW LEVEL SECURITY;
ALTER TABLE tldr.stories ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON SCHEMA tldr FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA tldr FROM PUBLIC;
INSERT INTO tldr.briefings (edition_date, title, coverage_note, source_run_at)
VALUES ('2026-12-30', 'Tech TL;DR', 'Last 24 hours, through 12:01 p.m. IST, December 30. Publication times for the two security reports weren’t available in the search results, so their precise inclusion in the 24-hour window is uncertain.', '2026-12-30 12:02:13+05:30');
INSERT INTO tldr.stories (briefing_id, display_order, headline, summary, source_links, action_note)
SELECT b.id, s.position, s.headline, s.summary, s.sources::jsonb, s.action_note
FROM tldr.briefings b
CROSS JOIN (VALUES
  (1, 'Google AI code stolen', 'Google disclosed that an attacker accessed a testing environment and copied code from two Gemini models. Google says it found no signs of access to customer, user or training data; the incident highlights the security risks around AI development infrastructure.', '[{"label":"Google","url":"https://blog.google/innovation-and-ai/technology/safety-security/unauthorized-exfiltration-testing-environment"}]', NULL::text),
  (2, 'PaperCut fixes under-attack software', 'PaperCut released fixes for its NG and MF print-management products after targeted attacks.', '[{"label":"The Hacker News","url":"https://thehackernews.com/2026/12/papercut-ships-urgent-patches-after.html"}]', 'Action for administrators: upgrade to the appropriate fixed release—26.0.8 or 25.0.15—and check for compromise; patching alone won’t remove an existing attacker.'),
  (3, 'HaloPSA servers targeted', 'Halo says attackers have exploited a flaw on some unpatched, self-hosted servers; hosted instances have been patched.', '[{"label":"The Hacker News","url":"https://thehackernews.com/2026/12/halo-confirms-hackers-are-exploiting.html"}]', 'Action for self-hosted customers: update and inspect for compromise, even if already patched.')
) AS s(position, headline, summary, sources, action_note)
WHERE b.edition_date = '2026-12-30';
COMMIT;
