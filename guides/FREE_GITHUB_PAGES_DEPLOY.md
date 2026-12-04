# Free Live Hosting Guide on GitHub Pages (`github.io`)

You can host Aditi on `https://<your-username>.github.io/<repo-name>/` for **₹0/month** using either option below:

## Option 1: GitHub Actions (Recommended, Automatic)
1. Push all project files to the `main` branch of your GitHub repository.
2. Open your repository **Settings -> Pages**.
3. Under **Build and deployment -> Source**, select **GitHub Actions**.
4. Wait ~1 minute for the **Deploy to GitHub Pages** workflow to finish, then open your live `github.io` URL.

## Option 2: Deploy from `/docs` Folder (No Actions Needed)
1. Pre-built static files are already generated in the `/docs` folder (`npm run build:pages`).
2. In your GitHub repository **Settings -> Pages**, set **Source** to **Deploy from a branch**, select **`main`** and folder **`/docs`**, and click **Save**.

> **Important:** Do **not** set the branch folder to `/ (root)` — the root `index.html` is the Vite source entry point (`/src/main.tsx`), which browsers cannot load without the build step.

## Free Google Sheets Lead Capture (Optional, ₹0)
1. Open a Google Sheet -> **Extensions -> Apps Script**, paste `infra/google-apps-script/Code.gs`, and deploy as a **Web app** (`Who has access: Anyone`).
2. Connect the URL whenever you want automatic sheet entries.
