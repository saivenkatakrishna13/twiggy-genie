# Task 01 · Account and profile backend

Act as a senior TypeScript and PostgreSQL engineer. Read ARCHITECTURE.md, README.md, package.json and src/lib/supabase. Work in the existing Next.js App Router project. Implement this task only. Leave the catalogue, MCP, Groq, styling and deployment for later.

1. Write a versioned Supabase SQL migration for public.profiles keyed by auth.users.id with cascade deletion. Support city, address, diet (veg, jain, eggetarian, nonveg), normalized allergen list and default budget in whole INR. Allow incomplete onboarding without silently assuming a diet. Enforce matching DB and Zod constraints. Document how future eval users can omit an address.
2. Enable row-level security. Grant authenticated users only the required read, insert and update permissions for their own row. Check both existing and new ownership. Deny anonymous access. Never trust a user ID from a request body.
3. Implement email/password signup, login, logout and GET/PUT /api/profile using the existing cookie client. Handle pending email verification, session refresh and sign-out. Verify the current identity with Supabase on protected requests. Prevent cross-site writes, avoid caching private responses and return safe errors. No admin key in user routes.
4. Include executable tests for validation and unauthorized access. Add a repeatable SQL or integration test proving user A cannot read, insert for, or edit user B's profile even through direct database API access. Explain how to run it on a disposable instance. Report unrun tests explicitly.
5. Update README setup, endpoint examples using fake values, and AI usage log. Run npm run check and fix regressions. Summarize changed files, test results, remaining gaps and how to explain ownership enforcement in an interview. Stop for review.

Do not open or print .env.local, use real credentials, apply remote migrations, push, commit or deploy. Use .env.example for variable names. Preserve existing work.
