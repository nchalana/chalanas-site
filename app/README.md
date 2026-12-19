# Chalanas app (React)

React 19 · TypeScript 7 · Vite 8 · Tailwind CSS 4 · React Router 8 · TanStack Query 5 · Zustand · Firebase 13

## Run on your computer

    cd /d D:\Documents\Chalanas\app
    npm install
    npm run dev

Then open http://localhost:5173. It talks to the real Chalanas Firebase project.

## Try it without touching real data

    npm run build:mock
    npx vite preview --outDir dist-mock

This swaps Firebase for in-memory fakes (folder `mock/`), so you can click through every screen safely.

## Deploying

Push to `main`. GitHub Actions installs, type-checks, builds `app/dist` and deploys it to Firebase Hosting.
Cloud Functions are unchanged and still deploy with `firebase deploy --only functions`.

## Where things are

- `src/pages/` one file per screen (Login, Home, Companies, Directory, Radar, Scheduler, Reports, Settings, Profile, Campaigns, Newsletter)
- `src/features/` drawers and logic shared between screens (records, CSV import, calendars)
- `src/lib/` Firebase setup, live CRM data store, formatting helpers
- `src/ui/` buttons, fields, drawer and other claymorphism building blocks
