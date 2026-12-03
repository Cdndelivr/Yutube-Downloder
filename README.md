# YTStitch — Zero-Storage YouTube Video & Audio Downloader

YTStitch is a user-focused YouTube video and audio downloader built with a **React + Vite + Tailwind CSS** frontend (`Client/`) and a **Node.js + Express + yt-dlp + FFmpeg** streaming backend (`Server/`).

It acts as a live mediator between YouTube and the user's browser—supporting **360p up to 4K 60fps and 8K (with sound)** as well as **Audio Only (M4A / WebM)**—without saving any video files on the server disk, and without user accounts, history, or admin panels.

---

## Project Structure

```text
youtube downloader/
├── Client/                     # React + Vite frontend (Paper-Cloud UI + SEO)
│   ├── public/
│   │   ├── logo.png            # Custom app icon & favicon
│   │   ├── robots.txt          # Search & AI crawler rules
│   │   ├── sitemap.xml         # Sitemap
│   │   └── llms.txt            # AI search engine summary
│   ├── src/
│   │   ├── layouts/MainLayout.jsx
│   │   ├── pages/Home.jsx
│   │   └── utils/api.js        # API_BASE_URL & UTF-8 safe base64url token helper
│   ├── index.html              # Meta tags, Open Graph, and JSON-LD schema
│   └── package.json
└── Server/                     # Node.js + Express live streaming backend
    ├── index.js                # Extraction, caching, parallel range relay & FFmpeg muxing
    └── package.json
```

---

## How It Works Right Now

1. **Instant Preview (`GET /api/preview`):** Fetches title, channel, and thumbnail via YouTube oEmbed so the UI renders immediately while formats load.
2. **Format Extraction (`GET /api/info`):** Runs `yt-dlp-exec` with Node.js configured as the JS runtime (`--js-runtimes node:...` and `--remote-components ejs:github`) and caches healthy extractions in memory for 30 minutes.
   - Prioritizes `https` direct streams and `>= 50fps` (60fps) formats.
   - Calculates combined `video + audio` sizes for HD/4K formats using `filesize`, YouTube's `clen` URL parameter, or `filesize_approx`.
3. **Fast Zero-Disk Streaming (`GET /cdn/:token` & `GET /api/download`):**
   - **Single-stream formats** (muxed 360p & audio-only) stream directly via a **512 KB initial burst** followed by **6 parallel 2 MB HTTP Range chunks**.
   - **High-quality video-only formats (480p–4K/8K)** are live-muxed (`-c copy`) with the best compatible audio track using `ffmpeg-static` into fragmented MP4 (`.mp4`) or MKV (`.mkv`) via a localhost-only non-seekable loopback stream (`/internal/stream/:id` with `-seekable 0`), keeping RAM bounded and disk usage at zero.

---

## Running Locally

### Prerequisites
- **Node.js `v20+`** (tested with `v22.15.0` — also used by `yt-dlp` as its JS runtime)

### 1. Start the Backend (`Server`)
```powershell
cd Server
npm install
node index.js
```
The API server starts at `http://localhost:3000` (configurable via `PORT`).

> **Important (`yt-dlp` updates):** YouTube regularly changes its player/streaming rules. If high resolutions (720p–4K) or audio formats stop appearing, update the bundled `yt-dlp` binary:
> ```powershell
> .\node_modules\yt-dlp-exec\bin\yt-dlp.exe -U
> ```

### 2. Start the Frontend (`Client`)
```powershell
cd Client
npm install
npm run dev
```
Open `http://localhost:5173/` in your browser.

### Frontend Checks & Production Build
```powershell
cd Client
npm run lint
npm run build
```

---

## Local vs. Server Hosting (Future Deployment Notes)

### Working Locally vs. Deploying to a Server
- **Running locally** works smoothly because downloads use your home/local IP address and local network speed, with no bandwidth billing.
- **Deploying to a live server** changes two major things:
  1. **Bandwidth Cost:** Because `Server/index.js` relays every MB of video between YouTube and the user, metered serverless hosts (Vercel, Netlify Functions, Render Free, Railway Free) will **time out** on large streams or exhaust free bandwidth caps (50–100 GB) quickly.
  2. **YouTube Datacenter IP Limits:** Cloud datacenter IPs are more likely than home IPs to trigger YouTube bot checks (`Sign in to confirm you're not a bot`) unless `yt-dlp` is kept updated and cookies/IP rotation are configured.

### Recommended Server Architecture
- **Frontend (`Client/dist`):** Host **free** on **Cloudflare Pages**, **Netlify**, or **Vercel** (static site). Set the environment variable:
  ```env
  VITE_API_URL=https://api.yourdomain.com
  ```
- **Backend (`Server/`):** Host on a **VPS with high/unmetered bandwidth** (behind Nginx/Caddy HTTPS reverse proxy):
  - **Free option:** Oracle Cloud Always Free ARM VPS (includes 10 TB/month outbound bandwidth).
  - **Best low-cost reliable option:** Hetzner, Netcup, Contabo, or OVH (20 TB to unmetered bandwidth for ~\$4–\$6/month).
- **Zero-Server-Bandwidth Alternative ($0 Hosting Forever):**
  - If you ever want to avoid server bandwidth completely, move extraction/merging into a **Browser Extension** or **Desktop/Mobile App** so YouTube streams directly to the user's own IP without passing through your server.

---

## API Endpoints Reference

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/api/preview?url=...` | Fast title, channel, and thumbnail lookup via oEmbed |
| `GET` | `/api/info?url=...` | Extracts available video & audio formats and estimated sizes |
| `GET` | `/cdn/:token` | Streams download from a UTF-8 safe base64url JSON payload |
| `GET` | `/api/download?url=...&itag=...` | Direct query-parameter download stream |
| `GET` | `/api/direct-url?url=...&itag=...` | Returns cached format URL and sanitized filename |
| `GET` | `/internal/stream/:id` | Localhost-only loopback relay for FFmpeg muxing |

---

## Before Pushing to GitHub

Make sure `node_modules/` and `Client/dist/` are ignored by `.gitignore` (and never commit cookies or `.env` secrets if you add them later).
