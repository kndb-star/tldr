BEGIN;
GRANT USAGE ON SCHEMA tldr TO anonymous;
GRANT SELECT ON tldr.briefings, tldr.stories TO anonymous;
CREATE POLICY tldr_public_read_briefings ON tldr.briefings FOR SELECT TO anonymous USING (true);
CREATE POLICY tldr_public_read_stories ON tldr.stories FOR SELECT TO anonymous USING (true);
COMMIT;
