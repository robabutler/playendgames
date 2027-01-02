# The guides' own site: playendgames.com/guides/

Not set up yet. Until it is, guide.html shows published guides (not listed by Google), and everything else works.

The pages, PDFs and words are kept out of this public repository, as they aren't under the GPL (this builder is).

1. **GitHub:** a new **private** repository, `playendgames-guides`. Add `.github/workflows/guides.yml` (a copy of guides.yml here) and
   `wrangler.jsonc`: `{"name": "playendgames-guides", "compatibility_date": "2027-01-01", "assets": {"directory": "./dist"}}`. Run the workflow once.
2. **Cloudflare:** Workers & Pages → Create → Import a repository → `playendgames-guides`. Then its Settings → Domains & Routes → Add → **Route**,
   `playendgames.com/guides/*`. **Test:** playendgames.com/guides/ shows the guides, and playendgames.com still shows the app.
3. **Here:** `GUIDES_SITE = true` in js/guideurl.js, so courses and the admin page link there.
4. **Publish starting the job at once** (until then it runs each morning, or by hand): a GitHub token that can only run that
   repository's workflows, kept in Supabase's vault and used by admin_publish_guide.
   Newspaper boards show as slate blue on these pages (the boards are already drawn there).
5. **Google Search Console:** submit `https://playendgames.com/guides/sitemap.xml`.
