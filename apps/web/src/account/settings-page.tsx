import { providerHref, providerNames } from "./auth";
import type { SignedInUser } from "../platform/session";
import { sourceNames } from "../listening/names";
import { Notice } from "../ui/notice";
import { Page } from "../ui/shell";
import { TokenDisplay } from "../ui/token";
import type { PageData } from "./settings";

const timeZones = (() => {
  const zones = Intl.supportedValuesOf("timeZone");
  return zones.includes("UTC") ? zones : ["UTC", ...zones];
})();

type SourceInfo = PageData["sources"][number];
type TokenInfo = PageData["tokens"][number];
type Logins = PageData["logins"];

function dayText(timestamp: number | null) {
  if (timestamp === null) return "never";
  return new Date(timestamp * 1000).toISOString().slice(0, 10);
}

const leadNames: Record<string, string> = {
  ...sourceNames,
  listenbrainz: "your phone",
};

function sourcesLead(sources: SourceInfo[]) {
  if (sources.length === 0)
    return "No sources connected. Plays feed your profile, your For you mix and your groups.";
  const names = sources.map((source) => leadNames[source.kind] ?? source.kind);
  const list =
    names.length === 1
      ? names[0]
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `Plays arrive from ${list}. They feed your profile, your For you mix and your groups.`;
}

function StatusPill({ source, on }: { source?: SourceInfo; on: string }) {
  if (source === undefined)
    return <span class="status-pill">Not connected</span>;
  if (source.status === "error")
    return <span class="status-pill is-bad">Needs attention</span>;
  if (source.status === "gap")
    return <span class="status-pill is-bad">Plays may be missing</span>;
  return <span class="status-pill is-on">{on}</span>;
}

function SourceProblems({ source }: { source?: SourceInfo }) {
  if (source === undefined) return null;
  return (
    <>
      {source.status === "gap" && (
        <p class="form-error">
          Uploads lost touch. Plays between the last aligned upload and the next
          one may be missing.
        </p>
      )}
      {source.status === "error" && (
        <p class="form-error">{source.error ?? "The last pull failed."}</p>
      )}
      {source.maybeMissing > 0 && (
        <p>
          Up to {source.maybeMissing} plays of repeated songs may be missing.
        </p>
      )}
    </>
  );
}

function RemoveSource({ source }: { source: SourceInfo }) {
  return (
    <div class="row">
      <p>Removing it deletes the plays it brought.</p>
      <form method="post" action="/settings/sources/remove" class="inline">
        <input type="hidden" name="id" value={source.id} />
        <button class="btn is-sm is-danger-soft">
          Remove {sourceNames[source.kind] ?? source.kind}
        </button>
      </form>
    </div>
  );
}

function TokenList({ tokens }: { tokens: TokenInfo[] }) {
  if (tokens.length === 0) return null;
  return (
    <ul class="token-list">
      {tokens.map((token) => (
        <li class="row" key={token.id}>
          <span>
            <code class="code-chip">…{token.hint}</code> created{" "}
            {dayText(token.createdAt)} · last used {dayText(token.lastUsedAt)}
          </span>
          <form method="post" action="/settings/tokens/revoke" class="inline">
            <input type="hidden" name="id" value={token.id} />
            <button class="btn is-sm">Revoke</button>
          </form>
        </li>
      ))}
    </ul>
  );
}

function TokenPill({
  tokens,
  issued,
}: {
  tokens: TokenInfo[];
  issued: boolean;
}) {
  if (issued) return <span class="status-pill is-on">Issued just now</span>;
  if (tokens.length === 0) return <span class="status-pill">No token</span>;
  return <span class="status-pill is-on">{tokens.length} active</span>;
}

function IssueToken({ kind }: { kind: string }) {
  return (
    <form method="post" action="/settings/tokens" class="inline">
      <input type="hidden" name="kind" value={kind} />
      <button class="btn is-sm">Issue a new token</button>
    </form>
  );
}

const downloadIcon = (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
  </svg>
);

export interface PageOptions {
  notice?: string;
  error?: string;
  field?: string;
  issuedToken?: string;
  issuedKind?: string;
}

export function settingsPage(
  user: SignedInUser,
  sources: SourceInfo[],
  tokens: TokenInfo[],
  logins: Logins,
  options: PageOptions,
  origin: string,
  paymentLink: string | undefined,
) {
  const { notice, error, field, issuedToken, issuedKind } = options;
  const uploadTokens = tokens.filter((token) => token.kind === "ytmusic");
  const scrobblerTokens = tokens.filter(
    (token) => token.kind === "listenbrainz",
  );
  const spotify = sources.find((item) => item.kind === "spotify");
  const ytmusic = sources.find((item) => item.kind === "ytmusic");
  const phone = sources.find((item) => item.kind === "listenbrainz");
  const cookieConnected = ytmusic !== undefined && ytmusic.hasSecret;
  const issuedHere = (kind: string) =>
    issuedToken !== undefined && (issuedKind ?? "ytmusic") === kind;
  const issued = (kind: string, label: string) =>
    issuedHere(kind) && (
      <>
        <TokenDisplay token={issuedToken as string} label={label} />
        <p class="form-hint">Shown once. Store it now.</p>
      </>
    );
  const fieldError = (name: string) =>
    field === name && error ? (
      <p class="form-error" id={`${name}-error`} role="alert">
        <b>Error:</b> {error}
      </p>
    ) : null;
  const invalid = (name: string) =>
    field === name && error
      ? { "aria-invalid": "true", "aria-describedby": `${name}-error` }
      : {};
  const topError = field === undefined && error !== undefined && (
    <p class="form-error" role="alert">
      <b>Error:</b> {error}
    </p>
  );
  return Page({
    title: "Settings",
    user,
    children: (
      <div class="settings">
        <header class="head">
          <h1>Settings</h1>
          <p class="lead">
            Signed in as <b>{user.name}</b> with{" "}
            {[logins.github && "GitHub", logins.google && "Google"]
              .filter(Boolean)
              .join(" or ")}
            .
          </p>
        </header>
        <nav class="settings-nav" aria-label="Settings">
          <a href="#sources">Sources</a>
          <a href="#account">Account</a>
          <a href="#data">Your data</a>
          <a class="is-danger" href="#delete">
            Delete account
          </a>
          <form class="nav-foot" method="post" action="/settings/sign-out">
            <button class="btn is-sm">Sign out</button>
          </form>
        </nav>
        <div class="settings-col">
          {notice !== undefined && <Notice>{notice}</Notice>}
          {topError}
          <section id="sources">
            <h2>Sources</h2>
            <p class="lead">{sourcesLead(sources)}</p>
            <div class="card">
              <div class="source" id="spotify">
                <header>
                  <h3>Spotify</h3>
                  <StatusPill source={spotify} on="Connected" />
                </header>
                <div class="row">
                  <p>
                    {spotify === undefined
                      ? "Spotify asks you to approve read access to your recently played tracks, then the service pulls them every few minutes."
                      : `Connected as ${spotify.account ?? "your account"}. The service pulls your recently played tracks every few minutes.`}
                  </p>
                  {(spotify === undefined || spotify.status === "error") && (
                    <a class="btn" href="/auth/spotify">
                      {spotify === undefined
                        ? "Connect Spotify"
                        : "Reconnect Spotify"}
                    </a>
                  )}
                </div>
                <SourceProblems source={spotify} />
                {spotify !== undefined && <RemoveSource source={spotify} />}
              </div>
              <div class="source" id="ytmusic">
                <header>
                  <h3>YouTube Music</h3>
                  {cookieConnected ? (
                    <StatusPill source={ytmusic} on="Connected" />
                  ) : (
                    <span class="status-pill">Not connected</span>
                  )}
                </header>
                {cookieConnected && (
                  <div class="row">
                    <p>The service pulls your history page every hour.</p>
                    <form
                      method="post"
                      action="/settings/ytmusic/disconnect"
                      class="inline"
                    >
                      <button class="btn is-sm">Disconnect cookie</button>
                    </form>
                  </div>
                )}
                <SourceProblems source={ytmusic} />
                <form method="post" action="/settings/ytmusic">
                  <div class="split">
                    <div class="form-block">
                      <label class="form-label" for="ytmusic-cookie">
                        Browser cookie
                      </label>
                      <span class="form-hint">
                        It signs the service in the same way it signs your
                        browser in.
                      </span>
                      {fieldError("cookie")}
                      <textarea
                        class="field"
                        id="ytmusic-cookie"
                        name="cookie"
                        placeholder="Paste the whole Cookie header"
                        required
                        spellcheck={false}
                        autocomplete="off"
                        {...invalid("cookie")}
                      />
                    </div>
                    <div class="form-block">
                      <label class="form-label" for="ytmusic-tz">
                        Time zone
                      </label>
                      <span class="form-hint">
                        For “Today” and “Yesterday”.
                      </span>
                      {fieldError("tz")}
                      <select
                        class="field"
                        id="ytmusic-tz"
                        name="tz"
                        data-local-zone
                        data-stored={ytmusic?.tz ?? undefined}
                        {...invalid("tz")}
                      >
                        {timeZones.map((zone) => (
                          <option
                            value={zone}
                            selected={zone === (ytmusic?.tz ?? "UTC")}
                          >
                            {zone}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <details class="disclosure" open={!cookieConnected}>
                    <summary>How to copy the cookie</summary>
                    <ol class="steps">
                      <li>
                        <span>
                          On music.youtube.com, open the developer tools’
                          Network tab.
                        </span>
                      </li>
                      <li>
                        <span>
                          Reload the page and open the history request.
                        </span>
                      </li>
                      <li>
                        <span>
                          Copy the whole Cookie request header and paste it
                          above.
                        </span>
                      </li>
                    </ol>
                  </details>
                  <div>
                    <button class="btn is-primary">
                      {cookieConnected
                        ? "Replace the cookie"
                        : "Connect YouTube Music"}
                    </button>
                  </div>
                </form>
                {ytmusic !== undefined && <RemoveSource source={ytmusic} />}
              </div>
              <div class="source" id="upload">
                <header>
                  <h3>Upload token</h3>
                  <TokenPill
                    tokens={uploadTokens}
                    issued={issuedHere("ytmusic")}
                  />
                </header>
                <p>
                  Pushing plays from a GitHub Action still works and feeds the
                  same source as YouTube Music. Store the token as{" "}
                  <code class="code-chip">UPLOAD_TOKEN</code> in the Action’s
                  secrets.
                </p>
                {issued("ytmusic", "New upload token")}
                <TokenList tokens={uploadTokens} />
                <div>
                  <IssueToken kind="ytmusic" />
                </div>
              </div>
              <div class="source" id="phone">
                <header>
                  <h3>Phone scrobbler</h3>
                  <TokenPill
                    tokens={scrobblerTokens}
                    issued={issuedHere("listenbrainz")}
                  />
                </header>
                <div class="split">
                  <ol class="steps">
                    <li>
                      <span>Install Pano Scrobbler on your Android phone.</span>
                    </li>
                    <li>
                      <span>
                        Add a ListenBrainz account with server{" "}
                        <code class="code-chip">{origin}</code> and this token.
                      </span>
                    </li>
                    <li>
                      <span>
                        Every play your phone reports appears on your profile.
                      </span>
                    </li>
                  </ol>
                  <div class="split-end">
                    <IssueToken kind="listenbrainz" />
                  </div>
                </div>
                {issued("listenbrainz", "New scrobbler token")}
                <TokenList tokens={scrobblerTokens} />
                <SourceProblems source={phone} />
                {phone !== undefined && <RemoveSource source={phone} />}
              </div>
            </div>
          </section>
          {(user.tier === "paid" || paymentLink !== undefined) && (
            <section id="supporter">
              <h2>Earshot+</h2>
              <div class="card sign-in-methods">
                <div class="source">
                  <div class="row">
                    <p class="data-note">
                      <b>{user.tier === "paid" ? "Supporter" : "Free plan"}</b>
                      <br />
                      {user.tier === "paid"
                        ? "Intro mode is unlocked: rounds can play each track from its start."
                        : "A $5 one-time payment unlocks intro mode: rounds play each track from its start."}
                    </p>
                    {user.tier !== "paid" && paymentLink !== undefined && (
                      <a
                        class="btn"
                        href={`${paymentLink}?reference_id=${user.id}`}
                      >
                        Get Earshot+
                      </a>
                    )}
                  </div>
                </div>
              </div>
            </section>
          )}
          <section id="account">
            <h2>Account</h2>
            <div class="card sign-in-methods">
              {(["github", "google"] as const).map((provider) => {
                const login = logins[provider];
                return (
                  <div class="source">
                    <div class="row">
                      <p class="data-note">
                        <b>{providerNames[provider]}</b>
                        <br />
                        {login === null
                          ? "Not linked. Link it to sign in with either."
                          : `Signs you in as ${login}.`}
                      </p>
                      {login === null && (
                        <a
                          class="btn"
                          href={providerHref(provider, "/settings#account")}
                        >
                          Link {providerNames[provider]}
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <form class="card is-pad" method="post" action="/settings/profile">
              <div class="form-block">
                <label class="form-label" for="name">
                  Profile name
                </label>
                <span class="form-hint">
                  Lowercase letters, digits and hyphens, no hyphen at either
                  end. Your page is at /u/&lt;name&gt;.
                </span>
                {fieldError("name")}
                <div class="field-wrap name-field">
                  <span class="prefix">/u/</span>
                  <input
                    class="field"
                    id="name"
                    name="name"
                    type="text"
                    value={user.name}
                    minlength={1}
                    maxlength={39}
                    required
                    spellcheck={false}
                    autocomplete="off"
                    {...invalid("name")}
                  />
                </div>
              </div>
              <label class="check-line" for="is_public">
                <input
                  class="check"
                  id="is_public"
                  name="is_public"
                  type="checkbox"
                  checked={user.isPublic === 1}
                />
                <span>
                  <b>Public profile</b>
                  <span class="form-hint">
                    A hidden profile returns 404 for the page, the JSON and the
                    card. Your plays still feed the playlist of any group you
                    belong to, and you can leave a group any time.
                  </span>
                </span>
              </label>
              <div>
                <button class="btn is-primary">Save profile</button>
              </div>
            </form>
          </section>
          <section id="data">
            <h2>Your data</h2>
            <div class="card">
              <div class="source">
                <div class="row">
                  <p class="data-note">
                    Download your plays as NDJSON, one play per line. Without
                    JavaScript the link returns the first 1,000 plays. The Link
                    header of each page points at the next.
                  </p>
                  <a
                    class="btn"
                    href="/settings/export"
                    id="export-all"
                    data-export-all={user.name}
                  >
                    {downloadIcon}
                    Download your plays
                  </a>
                </div>
                <p class="form-hint">
                  Your quiz answers are kept so the game can pick better songs.
                </p>
              </div>
            </div>
          </section>
          <section class="danger-card" id="delete">
            <h2>Delete account</h2>
            <p>
              Deletes every play, source, token and session of this account.
              There is no undo.
            </p>
            <form method="post" action="/settings/delete" class="form-block">
              <label class="form-label" for="confirm">
                Type <code>{user.name}</code> to confirm
              </label>
              {fieldError("confirm")}
              <div class="field-line">
                <input
                  class="field"
                  id="confirm"
                  name="confirm"
                  type="text"
                  data-arms="delete-account"
                  data-name={user.name}
                  required
                  spellcheck={false}
                  autocomplete="off"
                  {...invalid("confirm")}
                />
                <button class="btn is-danger is-form" id="delete-account">
                  Delete account
                </button>
              </div>
            </form>
          </section>
        </div>
      </div>
    ),
  });
}
