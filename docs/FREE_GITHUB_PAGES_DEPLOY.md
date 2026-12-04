# Free Live Hosting Guide on GitHub Pages (`github.io`)

You do **not** need AWS or any paid cloud server to showcase and run Aditi live for clinics. Follow these 4 steps to host it for **₹0/month** on `https://<your-username>.github.io/<repo-name>/`.

## Step 1: Push this repository to GitHub
```bash
git init
git add .
git commit -m "Aditi AI Receptionist"
git branch -M main
git remote add origin https://github.com/<your-username>/<repo-name>.git
git push -u origin main
```

## Step 2: Enable GitHub Pages (Free)
1. Open your GitHub repository -> **Settings** -> **Pages**.
2. Under **Build and deployment**, set **Source** to **GitHub Actions**.
3. The included workflow `.github/workflows/deploy-gh-pages.yml` automatically runs tests, builds the static bundle (`GITHUB_PAGES=true npm run build`), and publishes it to:
   `https://<your-username>.github.io/<repo-name>/`

## Step 3: Free Google Sheets Lead Capture (Optional, ₹0)
1. Create a Google Sheet for clinic bookings.
2. Open **Extensions -> Apps Script**, paste `infra/google-apps-script/Code.gs`, and click **Deploy -> New deployment -> Web app** (Who has access: **Anyone**).
3. Copy the Web App URL and pass it in your clinic link or paste it into **ROI & Branding**.

## Step 4: Optional Live AI Server Upgrade (Still Free Tier)
- GitHub Pages serves static HTML/JS/CSS only, so on `github.io` Aditi uses the fast built-in multi-language voice & browser speech mode automatically.
- Whenever you want the full Gemini Live WebSocket audio backend, deploy `server.ts` on any free-tier Node host (Render, Koyeb, or Google Cloud Run free tier) and set `VITE_API_BASE_URL` during the GitHub Pages build.
