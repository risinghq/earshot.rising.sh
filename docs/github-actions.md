# GitHub Actions

Two workflows in the template repository run `music-stats` on a schedule.
[`gist.yml`](../.github/workflows/gist.yml) runs it every day and updates your
Gist. [`upload.yml`](../.github/workflows/upload.yml) runs it every three hours
and posts your YouTube Music plays to the hosted service. You do not need a
machine of your own. The Gist stays the option that needs no account anywhere.

## Before you start

- A public Gist created at <https://gist.github.com>. Copy its ID from the URL.
- A
  [personal access token](https://github.com/settings/personal-access-tokens/new)
  with the Gists permission. With `YOUTUBE_COOKIE`, give it the Secrets read and
  write permission on the repository too, so the workflow can store the cookie
  Google renews. A repository an organization owns needs a GitHub App for that
  instead. See [Renewed cookie](#renewed-cookie).
- Credentials for at least one provider. See [Providers](providers.md).

## Set up the Gist

1. Create a repository from the
   [template](https://github.com/new?template_name=earshot.rising.sh&template_owner=risinghq).
2. Open the repository's Actions secrets settings and add:

   - `GIST_ID`
   - `GH_TOKEN`
   - `LASTFM_API_KEY` and `LASTFM_USERNAME`, or `YOUTUBE_COOKIE`, or both

3. Run the workflow once from the Actions tab: select **update gist**, then
   **Run workflow**.

The workflow builds `music-stats` from the repository's own source, so the first
run compiles the program, which takes a few minutes. Every daily run compiles it
again.

## Upload to the service

The hosted service keeps every play the YouTube Music history page holds and
serves a public profile, a JSON endpoint and an SVG card for your README. To
send it your plays, on top of the Gist or instead of it:

1. Create an upload token on the service's settings page. The page shows the
   token once, when you create it.
2. Open the repository's Actions secrets settings and add `UPLOAD_TOKEN` and
   `YOUTUBE_COOKIE`.
3. Run the workflow once from the Actions tab: select **upload plays**, then
   **Run workflow**.

The workflow does not compile `music-stats`. It downloads the binary that
[`release.yml`](../.github/workflows/release.yml) attaches to each release of
the upstream repository, with `gh release download`.

It runs every three hours. The history page holds about 200 plays, ten hours of
continuous listening, so a three-hour gap leaves a threefold margin before a
play falls off the page.

While `UPLOAD_TOKEN` is unset, the workflow skips the upload job, so the
template repository itself and a repository that only updates a Gist see no
failing run.

`UPLOAD_URL` and `MUSIC_STATS_TZ` are optional repository variables.
`UPLOAD_URL` points the upload at another service address
(`https://earshot.rising.sh` when unset). `MUSIC_STATS_TZ` names the time zone
that "Today" and "Yesterday" on the history page mean. See
[Configuration](configuration.md).

## Schedule

The Gist workflow runs daily at 00:00 UTC and the upload workflow every three
hours. Change the `cron` expression in
[`gist.yml`](../.github/workflows/gist.yml) or
[`upload.yml`](../.github/workflows/upload.yml) to run at other times.

GitHub disables a scheduled workflow in a repository with no activity for 60
days. Both workflows carry a `keepalive` job that runs on each scheduled run and
enables the workflow again through the API, which resets that count. It needs no
secret and makes no commit.

## Renewed cookie

Each Gist run asks Google to renew the YouTube session before it reads the
history, as a browser does. When Google sends new session cookies, the program
writes the renewed cookie to the file `YOUTUBE_COOKIE_OUT` names, and the
**Store the renewed YouTube cookie** step saves it as the `YOUTUBE_COOKIE`
secret with `gh secret set`. The step runs even when the program fails, because
the file is written before the history fetch. A token without the Secrets
permission fails the step, and the cookie falls behind the session until it
stops working.

A personal access token reaches only its owner's repositories, so it cannot
store the cookie in a repository an organization owns. There, create a GitHub
App owned by the organization with the repository permission Secrets set to read
and write and no webhook, and install it on the repository. Store its client ID
as the repository variable `APP_CLIENT_ID` and a private key as the secret
`APP_PRIVATE_KEY`. While `APP_CLIENT_ID` is set, the workflow stores the cookie
with a token minted from the App on each run, and `GH_TOKEN` needs only the
Gists permission.

The upload workflow does not renew the cookie. Use a separate session for it, as
[Providers](providers.md#keep-the-cookie-working) describes.

## Failed runs

A run fails when a provider fails, even if the other provider updated the Gist.
An upload run also fails when the service refuses the plays, for example on a
revoked `UPLOAD_TOKEN`. GitHub emails you about a failed scheduled run, so an
expired YouTube cookie shows up the next day. Replace the `YOUTUBE_COOKIE`
secret as [Providers](providers.md#keep-the-cookie-working) describes.

## Settings

To change `DAYS` or `TOP_N`, add them as repository variables, not secrets, at
`https://github.com/<username>/<repository>/settings/variables/actions`. An
unset or blank variable means the default. See [Configuration](configuration.md)
for their values.

The Gist workflow passes `GIST_ID`, `GH_TOKEN`, `LASTFM_API_KEY`,
`LASTFM_USERNAME`, `YOUTUBE_COOKIE`, `YOUTUBE_COOKIE_OUT`, `DAYS` and `TOP_N` to
the program, and nothing else. The upload workflow passes `YOUTUBE_COOKIE`,
`UPLOAD_TOKEN`, `UPLOAD_URL` and `MUSIC_STATS_TZ`, and nothing else.
