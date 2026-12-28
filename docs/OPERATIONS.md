# Running Bullion Board

What to do when something breaks, and the setup only the owner can do.
Provider steps were checked against their docs in December 2026. If a screen
looks different, trust the screen.

## When a deploy goes wrong

1. Open the project in Vercel, then **Deployments**.
2. Find the last deploy that worked, open its menu, choose **Instant Rollback**.
   The free plan can go back one production deploy, paid plans further.
3. Open `/api/health?deep=1` and the home page.
4. After a rollback Vercel stops putting new pushes live by itself. Fix the code
   (`git revert <commit>`, then push), check the preview, then choose **Promote**.

There is no database, so a rollback can never lose data. Practise it once.

## Alerts, logs and errors

| Question | Where |
|---|---|
| Is it up? | `/api/health` (app), `/api/health?deep=1` (app and price feed; 503 when the feed is down) |
| What failed? | Vercel, **Logs**. Lines are JSON: filter on `"level":"error"` or a request id |
| Which request? | Every `/api` answer carries `x-request-id`, and the log line has the same id |
| Error tracking | Set `SENTRY_DSN`. Server and browser errors go there |
| Alerts | Set `ALERT_WEBHOOK_URL` to a Slack or Discord incoming webhook |
| After each deploy | `.github/workflows/after-deploy.yml` tests the live copy. GitHub emails you if it fails |

FRED data uses each reader's own key and is never cached or stored, because FRED's
terms forbid it. There is no server FRED key; delete `FRED_API_KEY` from Vercel if set.

Keys are cut out of log lines before they are written.

## Who can call what

There are no accounts, so there is nothing to log in to. Every endpoint returns
public market data except these:

| Endpoint | Protection |
|---|---|
| `/api/ai/chat`, `/api/ai/chart` | 20 a minute for each visitor. The server's key is used for free models, or the one named in `OPENROUTER_MODEL`. A reader's own key can use any model |
| `/api/ai/testkey` | 10 a minute |
| `/api/article` | 30 a minute. Refuses private and local addresses |
| `/api/universe/refresh` | 3 an hour. Visitors share one crawl, and an index under 6 hours old is reused |
| `/api/live/*` | Only on your own computer, unless `LIVE_LINK_KEY` is set and sent |
| `/api/telemetry` | 60 a minute. Accepts only known fields |
| Everything else | 600 a minute |

All of them refuse writes sent from another website and bodies over 1 MB. Counts
are kept by each server copy, so step 6 below adds a limit in front of them all.

## Backups

Everything a reader saves is in their own browser. **Settings, Backup** saves it
to a file and restores it on any device. Keys are left out unless ticked.
`npm test` restores a backup to an empty device and compares it. The code itself
is backed up by GitHub.

## Owner setup, in order

**1. Put the work live.** Push to a branch called `staging`. Vercel builds it at
its own address, which is your staging site and is hidden from search engines.
Check it, then merge to `main`.

**2. Settings in Vercel.** Project, **Settings, Environment Variables**. All are
listed in `.env.example`. Set `NEXT_PUBLIC_SITE_URL` and
`NEXT_PUBLIC_CONTACT_EMAIL` first, then redeploy.

**3. Domain and SSL.** Buy a domain. In Vercel open **Settings, Domains**, add
it, and copy the DNS records shown there to your domain company. SSL is issued
by itself, usually minutes after the records are found. On Cloudflare, set the
record to "DNS only". Then update `NEXT_PUBLIC_SITE_URL`.

**4. Email records.** The app sends no email. To stop others faking your domain,
add these TXT records:
- `@` : `v=spf1 -all`
- `_dmarc` : `v=DMARC1; p=reject;`

If you later send mail from the domain, replace both with your mail company's
values and add its DKIM record.

**5. Spend caps.**
- OpenRouter: **Keys**, edit the key, set a credit limit with a monthly reset.
  Leave auto top-up off.
- Vercel: the free plan cannot run up a bill, it pauses instead. On Pro, turn on
  **Spend Management**, set an amount, alerts, and "pause production".

**6. Shared rate limit.** Vercel, **Firewall, Configure, New Rule**: path starts
with `/api/ai`, action Rate Limit, 30 requests in 60 seconds by IP. The free plan
allows one such rule.

**7. Uptime monitor.** In GitHub: **Settings, Secrets and variables, Actions,
Variables**, add `SITE_URL`. That switches on the check in `uptime.yml`, every 30
minutes. For faster alerts add a free monitor such as UptimeRobot on
`/api/health?deep=1`.

**8. Protect main.** GitHub, **Settings, Rules**: require a pull request and the
`check` and `browser` jobs on `main`.

**9. Search.** Add the domain in Google Search Console and Bing Webmaster Tools
and submit `/sitemap.xml`.

**10. Analytics.** Turn on Web Analytics and Speed Insights in Vercel, then set
`NEXT_PUBLIC_VERCEL_ANALYTICS=1`. They load only after a reader agrees.

**11. Test by hand.** A real Android phone, a real iPhone, Safari on a Mac or
iPad, and one pass with a screen reader (TalkBack or VoiceOver). Automatic tests
use Chrome at those screen sizes, which is not the same.

**12. Read the privacy policy and terms.** They describe what the code does. They
are not legal advice. Check each data source's terms before a public launch.

## If a key leaks

1. OpenRouter, **Keys**: create a new key with the same limit.
2. Vercel, **Environment Variables**: paste the new key, then redeploy.
3. Update `.env.local` on your computer.
4. Ask the AI desk one question, then delete the old key.
5. Check the activity page for use that was not yours.

Sentry and webhook keys follow the same order. `npm run scan:secrets` checks
the files, and `node scripts/secret-scan.mjs --history` checks every old commit.
