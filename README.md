# us
A small daily ritual for the people close to you.

## Setup
1. Create a Supabase project.
2. Run `supabase/schema.sql` once in the SQL Editor.
3. Authentication > URL Configuration: set Site URL and redirect URLs (`http://localhost:5173` and your live URL).
4. `cp .env.example .env` and fill in both values.
5. `npm install && npm run dev` (Node 22+)

## Deploy
Any static host. Build: `npm run build`, output: `dist`. Add the two `VITE_` variables in the host settings.
Commit the `package-lock.json` created by `npm install`.

## Privacy model
- Mood and hearts: visible to all your accepted connections.
- Quick messages and Board: visible only to the two people in that connection.
- Enforced by Row Level Security in the database, not by the UI.
- "Once per day" follows `app_day()` (UTC by default; edit it in the schema).
