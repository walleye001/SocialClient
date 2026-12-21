# Quietly

A local, Instagram-first viewer for content Instagram returns publicly. It requires Node.js 20.18.1 or later.

```powershell
npm install
npm start
```

Open http://127.0.0.1:3000. Enter an exact username or an Instagram profile, post, reel, or story URL. Shareable app URLs preserve the requested target. For name or topic searches, the optional web-search link opens Google; it is not Instagram's own search.

## GitHub Pages deployment

GitHub Pages hosts only the frontend. The Node backend must be hosted separately on a service that supports long-running Node applications and outbound HTTPS.

1. Deploy this repository to a Node host. Use `npm install` as the install command and `npm start` as the start command. On Render, the server automatically binds to `0.0.0.0` when Render supplies `RENDER=true`; on other hosts set `HOST` to `0.0.0.0`. Set `ALLOWED_ORIGIN` to your Pages origin, for example `https://walleye001.github.io` (no trailing slash or repository path). The host should provide `PORT`. If an existing `HOST` variable is set to localhost, remove it or change it to `0.0.0.0`.
   If `ALLOWED_ORIGIN` is omitted, the backend allows `https://walleye001.github.io` by default. For another Pages owner or a custom domain, set `ALLOWED_ORIGIN` to that exact origin.
2. In GitHub repository settings, under **Secrets and variables → Actions → Variables**, create `API_BASE_URL` with the backend's public HTTPS origin, for example `https://your-backend.example.com` (no path or trailing slash). It is public configuration, not a secret.
3. Under **Settings → Pages**, choose **GitHub Actions** as the source. Push to `main` or run the **Deploy GitHub Pages** workflow manually.

If `API_BASE_URL` is not set, Pages can deploy the interface but live lookups will display a configuration error. Changing the variable requires rerunning the workflow. The backend must be reachable over HTTPS; the browser sends requests to it directly. CORS allows the specified Pages origin but is not authentication or abuse prevention: anyone who knows the backend URL can send it requests. Use appropriate host-level rate limiting and monitoring before making it public.

The app reads public Instagram HTML using a Googlebot user-agent, which can return a different public rendering from a normal browser. It displays the previews, highlights, and media URLs that rendering exposes. Instagram can change, limit, or block these responses at any time. Full search, complete feeds, pagination, carousel items, video playback, active stories, tagged posts, and private or sign-in-only content are not guaranteed. The app does not bypass login or private-account controls.

## Privacy

By default the app listens on localhost, has no accounts, analytics, or request-history storage. Instagram receives page requests from the machine running the backend; media loads directly from Instagram/Meta CDNs in the browser, exposing the browser's network address to them. When deployed, the backend host and any infrastructure in front of it can observe requests and may keep logs. Clicking the optional Google search sends the entered query to Google. External Instagram links may require login. This is not anonymous browsing or a privacy proxy.

Run tests with `npm test`.
