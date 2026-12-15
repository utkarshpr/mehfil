# Mehfil

Mehfil is a React celebration planner with an admin workspace and a private guest guide for every event. The UI is built with React and Vite; the included Node server provides the saved-data API.

## Supabase setup

Events are stored in Supabase Postgres tables (events, guests, schedule_items, updates, tasks, vendors, expenses) and the owner signs in with Supabase Auth.

1. Create a project at supabase.com.
2. In the SQL editor, run `supabase/schema.sql`.
3. Copy `.env.example` to `.env` and fill in the URL, anon key and service-role key (Project Settings → API). Keep `.env` private; the service-role key is server-only.
4. Optional: to keep events from the old `data/mehfil.json`, run `npm run import:json`, then create your owner login on the setup screen.

## Run in development

1. Install Node.js 20 or newer.
2. Run `npm install` in this folder.
3. Run `npm run dev`.
4. Open `http://127.0.0.1:5173` and create the owner account.

The first owner account is created during setup. Use a password with at least 10 characters. Later visits show the sign-in screen.

## Deploy on Vercel

The API in `lib/app.mjs` is stateless, so it runs as a Vercel serverless function (`api/[...path].mjs`) and the Vite build is served as static files.

1. Import the GitHub repo in Vercel (framework preset: Vite).
2. Add environment variables: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. Optional: `PUBLIC_URL` for a custom domain.
3. Deploy. Open the site and create the owner account on first visit.

## Build and run the production bundle

Run `npm run build`, then `npm start`, and open `http://127.0.0.1:4173`.

## Features

- Multiple celebrations managed in one admin workspace.
- One-click sample wedding with engagement, haldi, sangeet, and wedding ceremony data.
- Event customization: hosts, date, venue, welcome text, cover photo URL, accent color, dress code, map link, and coordinator contact.
- Guest management: contact details, groups, plus ones, dietary requirements, private notes, RSVP status, search, filters, and check-in.
- First-visit guest travel form for arrival and return dates, times, transport modes, airport or station, flight or train number, and travelling party size. Hosts can review these details from the private admin guest list.
- Dedicated admin Travel plans view with arrival and return summaries, missing-plan follow-up, and CSV export.
- Guest-list CSV import and export. The import expects a `name` header; optional headers are `group`, `contact`, `email`, `phone`, `plusOnes`, and `dietary`.
- Schedule editing for functions and activities, with date, time, venue, dress code, and notes.
- Planning tasks with owners, due dates, priorities, progress, and completion tracking.
- Vendor directory with categories, contact details, quotes, booked status, and payments.
- INR budget target, expense entries, paid totals, and remaining-budget tracking.
- Guest event pages with RSVP, itinerary, venue details, and live announcements.
- Guest pages and the open admin event workspace refresh every 20 seconds.
- Private event links with unguessable tokens; guest pages do not return the admin guest list.
- Owner password changes and event data stored in Supabase.
- Motion for page entry, event cards, schedule items, and dialogs. Reduced-motion preferences are honored.
- Phone-width layout by default, including on desktop preview.

## More features

- **Functions:** each celebration can have many functions (haldi, mehendi, sangeet, wedding, reception), each with its own venue, map link and invited guests. Guests look themselves up by name to see their functions and reply Attending / Can't make it for each one.
- **WhatsApp:** one-tap invitation or reminder message per guest (uses the phone number in the guest's contact).
- **Wedding checklist:** one click adds a 24-step planning checklist with due dates counted back from the event date.
- **Catering & headcount:** confirmed headcount, dietary needs and attendance per function. Budget view shows spending by category.
- **Seating:** a table/seating label per guest, included in the CSV export.
- **Blessings wall:** guests leave messages on the guest page; hosts can remove any.
- **Push notifications:** guests can turn on live-update notifications (sound + vibration, works with the app closed); hosts get RSVP and blessing alerts. Needs `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` (`npx web-push generate-vapid-keys`). iPhone: add Mehfil to the Home Screen first.
- **Guest photo wall:** guests share photos from the guest page (2 MB each, up to 150); hosts can remove any.
- **RSVP deadline:** set a reply-by date in Event settings; guests see the days left.
- **Loading states:** a progress bar and spinners show whenever the app is working.
- **Personal invitation links:** every guest gets a private link (`/e/<event>?g=<code>`). Replies, photos and travel plans need it, so nobody can answer for someone else by typing their name. Copy or reset a link from the guest list (🔗 / ↻); WhatsApp messages use it automatically.
- **Entry pass and check-in:** guests can show a QR entry pass; hosts scan it at the door (Guest list → Scan check-in) or type the code.
- **Pickups:** hosts assign driver, vehicle and time per guest from Travel plans; guests see it on their page.
- **Bulk reminders:** one tap sends a notification to every guest with a pending reply; those without notifications are listed for WhatsApp. Limited to once every 3 hours.
- **Photo wall:** hosts can download all photos as a zip or turn sharing off; on the event day the wall moves to the top with a camera button.
- **Rate limiting:** public actions and sign-in are limited per visitor (stored in `rate_limits`); failed actions show a message with Retry.
- **Teams, photos, dark mode, installable PWA, delete workspace.**

## Sharing

For local use, `npm run dev` listens on this computer. For people on the same Wi-Fi, use `npm run dev:lan` and share the app origin shown in the browser. For a built deployment, set `HOST=0.0.0.0` and `PUBLIC_URL` to the public HTTPS origin, then run `npm start` behind an HTTPS reverse proxy. The app does not send SMS, WhatsApp, email, or push notifications; guests see updates when they open the guest page.

## Data and access

The app has one owner account and stores data in `data/mehfil.json`; back up this file while the server is stopped. Keep it private. Use HTTPS and a managed database before exposing the app publicly or storing sensitive guest data.
