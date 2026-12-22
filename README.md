# Quietly

A minimal Instagram and X viewer: username/direct-link search, profiles, and individual post dialogs. The same interface runs as a Firefox/Chromium extension or as a GitHub Pages frontend with a Node backend.

The muted GitHub icon in the header opens this repository in a new tab. Its inline mark is from [Simple Icons](https://github.com/simple-icons/simple-icons) (CC0); it does not load externally hosted icon assets.

## X

Choose **X** beside the search box and enter `@deerassociation`, or paste an X/Twitter profile or status URL. Direct links automatically select the correct platform. You can also enter `x:deerassociation` to select X explicitly.

- Public profile bio, avatar, rounded count labels, and the posts exposed by X's logged-out browser view.
- Text-only posts, photos, available multi-photo/mixed-media carousels, and native video playback when X supplies a public MP4.
- X profiles use a full-width feed with avatar/author, publication date, complete returned text above the media, and uncropped image previews. Long text and links wrap on mobile rather than being cut off. Click a post to open its full media controls.
- Public quoted posts retain their original author, date, text, photos and available videos in a separate quote box, rather than being mistaken for the quoting author's own media. Quoted media participates in the Media/Videos filters; open the post for quoted video controls. Protected or unavailable quotes are reported without exposing their content.
- Returned public X article details are reused when opening a feed card, avoiding a second slow or gated status lookup. They remain in page memory only; this does not unlock additional posts or media missing from the source.
- **Posts / Media / Videos** filters. Normal public scrolling is attempted; **Load more** appears only when more may be available. There is no fabricated cursor or guarantee of older posts.
- Local following works across both platforms. Existing Instagram follows remain unchanged; X follows use `x:username` internally, so same-name profiles stay separate. Available posts are merged by date.

X may expose only a small, stale, or selected timeline without sign-in. The following feed cannot guarantee the latest posts, and unavailable content, challenges, and sign-in gates are not bypassed. Search is by username or direct link, not X's authenticated keyword search.

There is no application-configured five-post limit. The logged-out source returned five posts for `@jack` during verification, and ordinary scrolling did not expose more. [React Tweet](https://github.com/vercel/react-tweet) targets individual public posts, not profile pagination; its syndication endpoint returned HTTP 403 from the test connection. [Twikit](https://github.com/d60/twikit) normally requires account login and has unresolved guest-client failures. [Nitter](https://github.com/zedeus/nitter) requires upstream account sessions and is archived. None is used as a silent third-party fallback or claimed to provide a complete accountless timeline.

Both modes use the same public DOM collector. A document-start script observes JSON responses to X's own browser requests and retains only validated media URLs and protected-account flags in transient page metadata. It does not replay API requests, copy credentials/tokens, or return media marked as belonging to protected accounts. This supplies portable MP4s when the site's player uses a non-portable `blob:` URL. If unavailable, the viewer explicitly reports thumbnail-only video.

The backend allows up to 45 seconds for X's public page to render. On a low-resource Render instance, an X lookup can take around 30 seconds; an empty page before its scripts finish is not treated as a successful empty profile.

Dates prefer visible `<time>` metadata. When X omits it, modern post IDs encode the actual creation timestamp using [Snowflake](https://github.com/twitter-archive/snowflake): `(id >> 22) + 1288834974657` milliseconds. This does not establish timeline completeness or freshness.

## Viewer controls and following feed

These features are available on the website and in the extension:

- **Load more posts** keeps the existing feed visible while fetching and preserves your scroll position, including when the request fails.
- **Dark mode / Light mode** saves your preference in local storage. Without a saved choice, the viewer follows your system theme.
- Publication dates appear on Instagram/X post cards and in post dialogs. Missing visible-card dates are fetched one at a time using metadata-only lookups, without replacing cached photos/captions or importing unrelated posts. These lookups pause while a post dialog is open. If the source omits a date or the lookup fails, the card says **Date unavailable**, with the reason in its tooltip; dates are never guessed from captions.
- Close a post with its close button, Escape, or a click on the surrounding background. Clicking inside the post does not close it. Closing or replacing a post stops its video/audio and releases the media source.
- Multi-photo posts have **Previous / Next** controls and an item counter. Mixed photo/video carousels are supported; changing items stops the previous video. Covers with unknown media type are fetched as full posts, not treated as complete cached images. Only explicitly identified single-image embeds/timeline items can open directly from their returned caption. If Instagram does not expose the children, the viewer says it can show only the cover.
- Click **Follow** on a profile, then open **Following** in the header. Followed profiles are saved in this browser's local storage, not in a social account or a server-side list. Use **Unfollow** to remove one.
- The following feed requests an available public batch from each saved profile, deduplicates posts separately per platform, and sorts by the actual publication date, newest first. **Refresh feed** checks again. It does not fetch every historical page or poll in the background. Undated posts are omitted with a warning; unavailable profiles are reported without discarding other profiles' results.

The viewer uses dates from public metadata and visible `<time>` elements. Instagram's initial public timeline can omit timestamps, so the following feed looks up undated posts individually to read their actual publication dates. The extension uses metadata-only temporary-tab requests for those lookups instead of copying every related thumbnail again. Sources that still omit dates cannot contribute those posts to a chronological following feed. Website and extension preferences are separate; different browser profiles, private windows, clearing site data, or removing an extension can remove saved preferences. Storage failures are shown explicitly.

## Firefox extension — no Render required

1. Download [the extension ZIP](https://walleye001.github.io/SocialClient/quietly-extension.zip), or run `npm install`, then `npm run build:extension` to build it locally.
2. Extract the generated ZIP from `web-ext-artifacts` to a folder.
3. In Firefox 140 or later, open `about:debugging#/runtime/this-firefox`.
4. Click **Load Temporary Add-on** and select the extracted `manifest.json`.
5. Click Quietly's toolbar icon. Select Instagram or X and search for a username or paste a post link.

Temporary add-ons are removed when Firefox restarts. A permanent installation requires Mozilla signing; this project does not yet have a signed distribution. Do not disable Firefox's extension-signing protections. For Chromium browsers, use **Load unpacked** on the extensions page instead.

The extension asks for scripting permission and access to Instagram and X/Twitter domains. It reuses a matching Instagram tab if one is already open, preserving the posts you have loaded there; otherwise it opens an inactive temporary tab on your connection. X always uses a new inactive tab so its media observer runs before the page loads. It reads the visible page and uses public “Show more posts”/scroll loading when available. Temporary tabs are closed afterward; your existing tabs are left open. The content is displayed in the extension's own page, not sent to Render or another provider. It does not collect passwords or copy cookies, but source tabs use your browser's existing session if you are signed in. This is not anonymous browsing.

Instagram thumbnails are copied into the extension's in-memory response so the reconstructed grid does not depend on loading those CDN URLs again outside Instagram. X images and videos use validated public Twitter CDN URLs directly. Failed thumbnails automatically try the individual public post route, and successful post details are reused when opening the post. Copy failures retain the original URL; if that also fails, the grid reports the post lookup/image error. No thumbnails are saved to disk.

**Load more posts** requests increasingly larger public grids, up to 60 posts per request. It is not a promise of 60 results: Instagram can stop loading sooner or require sign-in. The extension does not dismiss non-closeable gates, solve challenges, or access private content. Each post opens with its returned caption and public image/video preview; complete carousel and story playback are not guaranteed.

## Local Node app

Requires Node.js 22.12.0 or later.

```powershell
npm install
npm start
```

Open http://127.0.0.1:3000. Public HTML is tried first; profile requests can use a temporary headless Chromium browser to render and collect additional visible links. Browser requests are serialized to limit resource use. Puppeteer downloads Chromium during installation into `.cache`, which is not committed. The host must support Chromium and its system dependencies.

If a profile cannot be loaded, paste individual public post links into **Add links copied from the public profile**. Returned posts and their related previews form an explicitly labeled reconstructed collection, not a fabricated complete profile. Collections live only in the viewer page's memory and disappear on reload.

## GitHub Pages + Render

1. Deploy the repository as a Render Node Web Service. Use `npm ci` as the build command and `npm start` as the start command. Puppeteer's browser download must run during the build.
2. Render supplies `PORT` and `RENDER=true`; the app then binds to `0.0.0.0`. Remove any `HOST=127.0.0.1` variable.
3. Set `ALLOWED_ORIGIN` to your Pages origin, such as `https://walleye001.github.io`, with no trailing slash or repository path. That origin is the default if the variable is omitted.
4. Set the GitHub Actions repository variable `API_BASE_URL` to your Render HTTPS origin, with no path.
5. Choose **GitHub Actions** under repository **Settings → Pages**, then run **Deploy GitHub Pages**.

The repository's `.node-version` selects the latest Node 22 patch on Render instead of allowing a future major release from the minimum-version range. Remove any conflicting `NODE_VERSION` override in Render, or set it to `22`. In your Render service's **Settings → Health Checks**, set **Health Check Path** to `/health`. It returns HTTP 200 immediately without requesting Instagram and includes the deployed commit when Render supplies it. Save the setting and deploy the latest commit together; older releases do not have this endpoint.

GitHub Pages cannot run the backend. Render free services can sleep, and Chromium can exceed free-tier resource limits or fail if system dependencies are missing. Instagram may return different content to your browser and Render. A working local browser does not prove hosted access will work.

If the regular public profile request fails or exposes no posts, the backend tries Instagram's public profile embed before launching Chromium. That embed can expose six posts with their captions, thumbnails, follower count and total post count even when the normal profile redirects to sign-in. The backend also loads one of those public posts to collect additional same-profile links, deduplicated by shortcode; other profiles' recommendations are excluded. The viewer reconstructs the returned posts and opens already-returned captions without another post lookup. It labels this limited source explicitly; missing bio/following data and the remaining feed are not fabricated. Embeds may be disabled or unavailable for a profile.

The website also supports Instagram's logged-out timeline cursor, following the public protocol demonstrated by [Gramless](https://github.com/catsovercash/gramless/blob/main/internal/instagram/pagination.go). It obtains the public profile ID and fresh anonymous request tokens from returned profile/post HTML, never from a user's cookies or account. **Load more posts** appends the next 12-post batch without a 60-post total limit. Feed cursors expire after ten idle minutes; anonymous bootstrap state stays in bounded server memory and is never included in API responses. Reload the profile if its cursor expires. Rate limits, sign-in requirements and malformed responses are reported explicitly; the limited embed fallback is retained when public pagination is rejected.

Bio, display name, counts and direct profile links are read from public structured data. When only an embed is available, the backend tries the public profile metadata query demonstrated by [instagrapi](https://github.com/subzeroid/instagrapi/blob/master/instagrapi/mixins/user.py), using only its own fresh anonymous request tokens. Metadata failures remain explicit. Reel thumbnails are not treated as complete post details: opening a reel fetches its public post data, including available MP4 URLs, and displays a native video player. Video URLs are accepted only from the logged-out, non-gated media payload.

The **Tagged** tab requests the actual tagged page and keeps it separate from the profile's own posts. Instagram currently redirects the logged-out `deerassociation/tagged/` page to sign-in; the older public tagged query also returned HTTP 401 during validation. The viewer shows that restriction and the original tagged-page link rather than presenting unrelated posts or an empty successful feed.

## Privacy and limitations

There are no app accounts, analytics, or saved viewing history. Only your theme preference and explicitly followed profiles are saved locally; fetched posts and media are not saved to local storage. Instagram or X receives requests; preview media loads from Instagram/Meta or Twitter CDNs. In web mode, Render and its infrastructure can observe and log requests, including the individual profiles requested for a following feed. CORS restricts browser reads to the configured origin, but is not authentication or abuse protection; use host-level rate limiting before exposing a busy backend publicly.

Only public content returned by the source is displayed. Neither mode guarantees a complete or latest feed, active stories, tagged posts, keyword search, or playback of every video/carousel. Search accepts usernames and direct links; it is not either platform's authenticated keyword-search API.

Inputs such as `deerassociation`, `@deerassociation`, `https://www.instagram.com/deerassociation/`, and `instagram.com/deerassociation/` all resolve to the same profile. Post and reel URLs also accept an omitted `https://` prefix. Tracking parameters are removed. A failed profile lookup displays its error, not an empty pretend profile or a requirement to supply a post link.

Run `npm test` and `npm run lint:extension` for validation.
