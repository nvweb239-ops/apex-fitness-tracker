# APEX IRON — Personal Body & Fitness Tracker

A production-ready, offline-first fitness and nutrition tracking Progressive Web App (PWA) built with **React 18**, **TypeScript**, **Vite**, **Tailwind CSS**, **Recharts**, and **Firebase / IndexedDB**.

## Features
- **Minimal Athletic Dashboard**: Clean Black + Grey + Red UI with RGB circular progress rings (Red → Yellow → Green) and smooth horizontal gradient progress bars.
- **Body Profile & Metabolic Calculator**: Automatic BMI, BMR, TDEE, and daily macro targets using the Mifflin-St Jeor equation.
- **Verified Indian & Global Nutrition Tracker**: Searchable food database (Roti, Dal, Paneer, Poha, Idli, Dosa, Chicken, Eggs, Fruits, Nuts), custom food builder, favorites, and AI Food Scanner integration hook.
- **Automatic Step Counter & Walking Sessions**: Real `DeviceMotionEvent` accelerometer step detection with Start / Pause / Resume / Stop controls, manual step fallback, distance & calorie calculations, and 7-day bar charts.
- **Weight, Measurements & Fitness Reports**: Interactive 7D/30D/90D/All-Time weight trend graphs, body measurement logs, and 14-day calorie/protein reports.
- **Offline-First Storage & Persistent Login**: User-isolated IndexedDB cache (`apex_iron_offline_db`) with conflict-safe sync queue (`ONLINE`, `OFFLINE`, `SYNCING` indicator) and persistent sessions.
- **Installable PWA**: Configured with `vite-plugin-pwa`, manifest, and custom icons for Android and iOS.

## Local Development
1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env.local` (optional — works offline-first out of the box):
   ```bash
   cp .env.example .env.local
   ```
3. Start the dev server:
   ```bash
   npm run dev
   ```
4. Build for production:
   ```bash
   npm run build
   ```

## Deploy to GitHub & Vercel
1. Initialize a Git repository and push all extracted files to GitHub.
2. Go to [vercel.com](https://vercel.com), click **Add New → Project**, and import your GitHub repository.
3. Vercel automatically detects **Vite** (`npm run build` → `dist`).
4. Add any optional `VITE_*` environment variables in Vercel Project Settings and click **Deploy**.
  
