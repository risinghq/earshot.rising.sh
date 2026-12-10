import type { t } from "../platform/db";
import type { SignedInUser } from "../platform/session";
import { Notice } from "../ui/notice";
import { Monogram } from "../ui/person";
import { Segmented } from "../ui/segmented";
import { Page } from "../ui/shell";
import { CopyButton, TokenDisplay, TokenField } from "../ui/token";

type FriendRow = Pick<typeof t.users.$inferSelect, "id" | "name" | "isPublic">;

interface RequestRow {
  id: number;
  name: string;
}

export interface PageData {
  user: SignedInUser;
  link: string;
  friends: FriendRow[];
  incoming: RequestRow[];
  outgoing: RequestRow[];
}

export interface PageOptions {
  notice?: string;
  error?: string;
  field?: string;
}

export function friendsPage(
  data: PageData,
  options: PageOptions,
  origin: string,
) {
  const { user, friends, incoming, outgoing } = data;
  const { notice, error, field } = options;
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
  const linkUrl = `${origin}/friends/add/${data.link}`;
  const nameField = (
    <div class="field-wrap">
      <span class="prefix">/u/</span>
      <input
        class="field"
        id="name"
        name="name"
        type="text"
        maxlength={39}
        required
        spellcheck={false}
        autocomplete="off"
        {...invalid("name")}
      />
    </div>
  );
  const alone =
    friends.length === 0 && incoming.length === 0 && outgoing.length === 0;
  return Page({
    title: "Friends",
    user,
    nav: "groups",
    children: (
      <div id="friends-body" class="contents">
        <header class="head">
          <div>
            <h1>Friends</h1>
            <p class="lead">
              Friends fill a group together, and the group’s playlist blends
              what each member plays.
            </p>
          </div>
          <PeopleSwitch current="friends" requests={incoming.length} />
        </header>
        {notice !== undefined && <Notice>{notice}</Notice>}
        {topError}
        {alone ? (
          <div class="friends is-alone">
            <div class="empty-card">
              <span class="circles" aria-hidden="true">
                <Monogram name={user.name} />
                <span class="ghost" />
                <span class="ghost" />
              </span>
              <h2>No friends yet</h2>
              <p>
                Send your link. Anyone signed in who opens it can add you in one
                tap.
              </p>
              <TokenField token={linkUrl} label="Your friend link" />
              <CopyButton
                label="Copy your link"
                className="btn is-primary is-lg is-block"
              />
            </div>
            <form
              class="card is-pad"
              method="post"
              action="/friends/request"
              data-inline="friends-body"
            >
              <label class="card-title" for="name">
                Or add by profile name
              </label>
              {fieldError("name")}
              <div class="field-line is-inline">
                {nameField}
                <button class="btn is-form">Send</button>
              </div>
            </form>
          </div>
        ) : (
          <div class="friends">
            <div class="friends-col">
              {incoming.length + outgoing.length > 0 && (
                <section class="people">
                  <header>
                    <h2>Requests</h2>
                  </header>
                  <div class="card">
                    <ul>
                      {incoming.map((request) => (
                        <li class="prow is-request" key={request.id}>
                          <span class="who">
                            <Monogram name={request.name} />
                            <span class="who-text">
                              <span class="name">{request.name}</span>
                              <span class="sub">Wants to be your friend</span>
                            </span>
                          </span>
                          <div class="actions">
                            <form
                              method="post"
                              action="/friends/requests/accept"
                              data-inline="friends-body"
                            >
                              <input
                                type="hidden"
                                name="id"
                                value={request.id}
                              />
                              <button class="btn is-primary">Accept</button>
                            </form>
                            <form
                              method="post"
                              action="/friends/requests/decline"
                              data-inline="friends-body"
                            >
                              <input
                                type="hidden"
                                name="id"
                                value={request.id}
                              />
                              <button class="btn">Decline</button>
                            </form>
                          </div>
                        </li>
                      ))}
                      {outgoing.map((request) => (
                        <li class="prow is-sent" key={request.id}>
                          <span class="who">
                            <Monogram name={request.name} waiting />
                            <span class="who-text">
                              <span class="name">{request.name}</span>
                              <span class="sub">Sent · waiting for them</span>
                            </span>
                          </span>
                          <form
                            method="post"
                            action="/friends/requests/cancel"
                            data-inline="friends-body"
                          >
                            <input type="hidden" name="id" value={request.id} />
                            <button class="btn is-sm">Cancel</button>
                          </form>
                        </li>
                      ))}
                    </ul>
                  </div>
                </section>
              )}
              <section class="people">
                <header>
                  <h2>Your friends</h2>
                  <span class="count">{friends.length}</span>
                </header>
                <div class="card">
                  {friends.length === 0 ? (
                    <p class="people-none">
                      No friends yet. Answer a request, send one, or share your
                      link.
                    </p>
                  ) : (
                    <ul>
                      {friends.map((friend) => (
                        <li class="prow" key={friend.id}>
                          <FriendWho friend={friend} />
                          <form
                            method="post"
                            action="/friends/remove"
                            data-inline="friends-body"
                          >
                            <input type="hidden" name="id" value={friend.id} />
                            <button class="btn is-quiet">Remove</button>
                          </form>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </section>
            </div>
            <div class="friends-col">
              <form
                class="card is-pad"
                method="post"
                action="/friends/request"
                data-inline="friends-body"
              >
                <h2 class="card-title">Add by name</h2>
                <div class="form-block">
                  <label class="form-label" for="name">
                    Profile name
                  </label>
                  <span class="form-hint">
                    The exact name on their profile.
                  </span>
                  {fieldError("name")}
                  <div class="field-line">
                    {nameField}
                    <button class="btn is-primary is-form">
                      Send a request
                    </button>
                  </div>
                </div>
              </form>
              <section class="link-card">
                <h2 class="card-title">Your friend link</h2>
                <p>Anyone signed in who opens it can add you in one tap.</p>
                <TokenDisplay
                  token={linkUrl}
                  label="Your friend link"
                  primary
                />
                <div class="foot">
                  <span>Resetting stops the old link.</span>
                  <form method="post" action="/friends/link/reset">
                    <button class="btn is-sm">Reset link</button>
                  </form>
                </div>
              </section>
            </div>
          </div>
        )}
      </div>
    ),
  });
}

function FriendWho({ friend }: { friend: FriendRow }) {
  const inner = (
    <>
      <Monogram name={friend.name} />
      <span class="who-text">
        <span class="name">{friend.name}</span>
      </span>
    </>
  );
  return friend.isPublic === 1 ? (
    <a class="who" href={`/u/${encodeURIComponent(friend.name)}`}>
      {inner}
    </a>
  ) : (
    <span class="who">{inner}</span>
  );
}

// Groups and friends share one place in the site nav; this switch moves
// between them and counts the requests that wait for an answer.
export function PeopleSwitch({
  current,
  requests,
}: {
  current: "groups" | "friends";
  requests: number;
}) {
  return (
    <div class="sub-switch">
      <Segmented
        label="Groups and friends"
        options={[
          { label: "Groups", href: "/groups", current: current === "groups" },
          {
            label: "Friends",
            href: "/friends",
            current: current === "friends",
            badge:
              requests > 0 ? (
                <>
                  {requests}
                  <span class="sr-only"> waiting</span>
                </>
              ) : undefined,
          },
        ]}
      />
    </div>
  );
}

export function linkPage(
  user: SignedInUser | null,
  children: Parameters<typeof Page>[0]["children"],
) {
  return Page({
    title: "Friend link",
    user,
    nav: "groups",
    children: <div class="signed-out">{children}</div>,
  });
}
