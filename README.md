# Quietly

Browse public Instagram profiles and posts in a simple viewer. No Quietly account is required. Search for a profile or paste a post link, browse the available previews, and open a post to view its caption and media.

[Open Quietly](https://walleye001.github.io/SocialClient/)

## Preview

![Quietly profile page with a grid of post previews](./docs/preview-profile.png)

*Screenshots show the public [@deerassociation](https://www.instagram.com/deerassociation/) profile. Its posts and profile details may change; live profiles may return different or fewer previews.*

## Using Quietly

1. Enter an Instagram username, profile link, or post/reel link, then select **Search**. Usernames can be entered with or without `@`.
2. Browse the profile tabs. Select a preview to open the post; use **Previous** and **Next** to move through available carousel items.
3. Select **Follow** on a profile to add it to **Following**. The following feed combines available dated posts from your followed profiles; it is not a complete history.
4. Choose **Dark mode** or **Light mode** to change the appearance.

The viewer only shows content returned by the source. It cannot guarantee the newest or complete feed, and some profiles, posts, videos, or carousel items may be unavailable or require sign-in. **Load more posts** asks for more when available; it cannot bypass source limits or access private content.

### Experimental X support

X is an unofficial, experimental option—not a core feature. Open **Experimental platforms** below the search field and choose **Use X (experimental)**. You can also paste an X/Twitter profile or post link to select it directly. X may return a limited or stale timeline, and this feature may stop working if X changes its pages. It does not provide authenticated keyword search or bypass sign-in gates.

## Website or browser extension?

### Website

Use [Quietly online](https://walleye001.github.io/SocialClient/). The website relies on a backend service, which may take a little time to wake up. The site and backend process your requested profile links to retrieve public content.

### Firefox or Chromium extension

The extension reads source pages in your browser and does not send page content to Quietly's hosted backend.

1. Download the [extension ZIP](https://walleye001.github.io/SocialClient/quietly-extension.zip) and extract it.
2. **Firefox 140+:** open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select the extracted `manifest.json`.
3. **Chromium:** open the browser's extensions page, enable developer mode, choose **Load unpacked**, and select the extracted folder.
4. Open Quietly from the browser toolbar and search for a profile or paste a post link.

Firefox temporary add-ons are removed when Firefox restarts. The extension requests permission to read Instagram and X pages so it can display their public content. If you are signed in to a source site, your browser may use that existing session; Quietly does not collect your password or copy your cookies. This is not anonymous browsing.

## Privacy and saved settings

- Quietly has no app accounts, analytics, or saved viewing history.
- Your theme choice and followed-profile list are stored in that browser's local storage. Website and extension settings are separate.
- Fetched posts are kept in page memory, not saved as viewing history.
- Instagram or X receives requests for the content you open. Preview media is loaded from the relevant platform's media servers.
- In website mode, the hosting/backend provider may process or log the profile links needed to fulfill requests. In extension mode, page collection happens in your browser.

## If something does not load

- Try again later; a source may be unavailable, rate-limited, or requiring sign-in.
- Use **Open original profile** or the post's original link to check whether the content is available on the source site.
- A blank or incomplete feed does not mean the profile has no posts. Only the posts returned by the source can be shown.
- For the website, a sleeping or resource-limited backend can make requests slow or unavailable. The extension is an alternative that uses your browser connection.

<details>
<summary>For contributors and self-hosting</summary>

### Run locally

Requires Node.js 22.12.0 or later. Puppeteer downloads Chromium during installation.

```powershell
npm install
npm start
```

Open `http://127.0.0.1:3000`.

Run the checks with:

```powershell
npm test
npm run lint:extension
```

### Build the extension

```powershell
npm install
npm run build:extension
```

The ZIP is created in `web-ext-artifacts`.

### Deploy the website

The frontend is static and needs a Node backend for profile requests. For a GitHub Pages + Render deployment:

1. Deploy this repository as a Render Node web service with build command `npm ci` and start command `npm start`.
2. Set `ALLOWED_ORIGIN` to the Pages origin (for example, `https://walleye001.github.io`).
3. Set the GitHub Actions repository variable `API_BASE_URL` to the Render HTTPS origin.
4. Configure GitHub Pages to deploy with **GitHub Actions**, then run **Deploy GitHub Pages**.

Render's health check path can be set to `/health`. The backend requires Chromium and its system dependencies; constrained hosts may not have enough resources to render pages reliably.

</details>
