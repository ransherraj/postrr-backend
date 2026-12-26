# Postrr Backend (API Only)

Standalone API server for the **Postrr** React Native mobile app (and any future frontend). Contains zero frontend UI or website pages.

## Deploy on Render

1. Push this folder (`postrr-backend/`) as its own GitHub repository **or** set Render's **Root Directory** to `postrr-backend`.
2. In Render, create a **Web Service** (or import `render.yaml` as a Blueprint).
   - **Runtime:** Node 20+
   - **Build Command:** `npm install --legacy-peer-deps && npx prisma generate && npx prisma migrate deploy && npm run build`
   - **Start Command:** `npm start`
   - **Health Check Path:** `/api/health`
3. Set environment variables (see `.env.example`):
   - `DATABASE_URL`
   - `MONGODB_URI` (and optional `MONGODB_DB`)
   - `REDIS_URI` (optional)
   - `NEXTAUTH_URL` (your Render URL, e.g. `https://postrr-backend.onrender.com`)
   - `NEXTAUTH_SECRET` (strong random string)
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `GOOGLE_ANDROID_CLIENT_ID` (must match `EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID` in `mobile/.env`)
   - `GOOGLE_IOS_CLIENT_ID` (if building iOS)
   - `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` from a Firebase service account (required for Android FCM delivery; keep private; escaped `\\n` in the key is supported)
   - `STORAGE_DRIVER=mongodb` (or `s3`)
4. Once deployed, confirm:
   - `GET https://<your-service>.onrender.com/` → `{ "ok": true, "service": "postrr-backend" }`
   - `GET https://<your-service>.onrender.com/api/health` → `{ "ok": true }`
5. Put your Render URL into `mobile/.env`:
   ```env
   EXPO_PUBLIC_API_URL=https://<your-service>.onrender.com
   ```

## Local development

```bash
npm install --legacy-peer-deps
copy .env.example .env
npx prisma generate
npm run dev
```
