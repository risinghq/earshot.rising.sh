import type { SignedInUser } from "../platform/session";
import { PeopleSwitch } from "./friends-page";
import type { Group, GroupCard, Member } from "./groups";
import { youtubePlaylistUrl, type PartyTrack } from "./party-blend";
import { Notice } from "../ui/notice";
import {
  BackLink,
  Cover,
  Monogram,
  MonoStack,
  Mosaic,
  playIcon,
} from "../ui/person";
import { Page } from "../ui/shell";

export const nameLength = 60;
const stackSize = 3;
const foldRows = 8;

const groupSeed = (group: Group) => group.name;

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

const chevronRight = (
  <svg class="chev" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M9 5l7 7-7 7" />
  </svg>
);

function ErrorLine({ error }: { error?: string }) {
  return error === undefined ? null : (
    <p class="form-error" role="alert">
      <b>Error:</b> {error}
    </p>
  );
}

function GroupList({ groups }: { groups: GroupCard[] }) {
  if (groups.length === 0)
    return (
      <div class="card">
        <p class="people-none">
          No groups yet. Make one, then add friends to it.
        </p>
      </div>
    );
  return (
    <ul class="group-cards">
      {groups.map((group) => (
        <li key={group.id}>
          <a class="group-card" href={`/groups/${group.id}`}>
            <Mosaic seed={groupSeed(group)} />
            <span class="body">
              <span class="name">{group.name}</span>
              <span class="members">
                <MonoStack names={group.names.slice(0, stackSize)} />
                {count(group.names.length, "member", "members")}
              </span>
            </span>
            {chevronRight}
          </a>
        </li>
      ))}
    </ul>
  );
}

function NewGroup({ friends, error }: { friends: Member[]; error?: string }) {
  return (
    <form class="card is-pad new-group" method="post" action="/groups">
      <h2 class="card-title">New group</h2>
      <ErrorLine error={error} />
      <div class="form-block">
        <label class="form-label" for="name">
          Name
        </label>
        <input
          class="field"
          id="name"
          name="name"
          type="text"
          maxlength={nameLength}
          required
          spellcheck={false}
          autocomplete="off"
        />
      </div>
      <div class="form-block" role="group" aria-labelledby="pick-label">
        <span class="form-label" id="pick-label">
          Add friends
        </span>
        {friends.length === 0 ? (
          <span class="form-hint">
            Add friends on the <a href="/friends">Friends</a> page to bring them
            in.
          </span>
        ) : (
          <div class="pick-list">
            {friends.map((friend) => (
              <label class="pick-row" key={friend.id}>
                <Monogram name={friend.name} />
                <span class="name">{friend.name}</span>
                <input
                  class="check"
                  type="checkbox"
                  name="member"
                  value={friend.id}
                />
              </label>
            ))}
          </div>
        )}
      </div>
      <button class="btn is-primary is-lg is-block">Make the group</button>
    </form>
  );
}

export function listPage(
  user: SignedInUser,
  data: { groups: GroupCard[]; friends: Member[]; requests: number },
  options: { error?: string },
) {
  return Page({
    title: "Groups",
    user,
    nav: "groups",
    children: (
      <>
        <header class="head">
          <div>
            <h1>Groups</h1>
            <p class="lead">
              A group blends what its members play into one playlist that opens
              on YouTube.
            </p>
          </div>
          <PeopleSwitch current="groups" requests={data.requests} />
        </header>
        <div class="groups">
          <GroupList groups={data.groups} />
          <NewGroup friends={data.friends} error={options.error} />
        </div>
      </>
    ),
  });
}

export interface GroupPageData {
  group: Group;
  members: Member[];
  friends: Member[];
  items: PartyTrack[];
  mine: boolean;
}

function MemberWho({ member }: { member: Member }) {
  const inner = (
    <>
      <Monogram name={member.name} />
      <span class="who-text">
        <span class="name">{member.name}</span>
      </span>
    </>
  );
  return member.isPublic === 1 ? (
    <a class="who" href={`/u/${encodeURIComponent(member.name)}`}>
      {inner}
    </a>
  ) : (
    <span class="who">{inner}</span>
  );
}

function missingNote(items: PartyTrack[]) {
  const missing = items.filter((item) => item.videoId === null).length;
  if (missing === items.length)
    return "None of these tracks has a YouTube link yet.";
  if (missing === 0) return "Every track opens on YouTube.";
  return `${missing} of ${items.length} tracks have no YouTube link and are skipped.`;
}

function GroupHero({ data }: { data: GroupPageData }) {
  const { group, members, items } = data;
  const url = youtubePlaylistUrl(items);
  const sub = `${count(members.length, "member", "members")} · ${count(items.length, "track", "tracks")}`;
  const play = (
    <>
      {playIcon}
      Play on YouTube
    </>
  );
  return (
    <section
      class={
        items.length === 0
          ? "hero-stage is-group is-empty"
          : "hero-stage is-group"
      }
    >
      {items.length === 0 ? (
        <span class="mosaic is-empty" aria-hidden="true">
          <i />
          <i />
          <i />
          <i />
        </span>
      ) : (
        <Mosaic seed={groupSeed(group)} />
      )}
      <div class="hero-text">
        <p class="kicker">Group blend</p>
        <h1 class="hero-title">{group.name}</h1>
        <p class="hero-sub with-stack">
          <MonoStack names={members.slice(0, stackSize).map((m) => m.name)} />
          <span>{sub}</span>
        </p>
      </div>
      <div class="hero-foot">
        {items.length === 0 && (
          <div class="hero-empty">
            <h2>Nothing to blend yet</h2>
            <p>
              Nobody in this group has any plays yet. When someone connects a
              source in Settings, their plays show up here.
            </p>
          </div>
        )}
        {url === null ? (
          <button class="btn is-primary is-play" type="button" disabled>
            {play}
          </button>
        ) : (
          <a
            class="btn is-primary is-play"
            href={url}
            target="_blank"
            rel="noreferrer"
          >
            {play}
          </a>
        )}
        {items.length > 0 && <p class="hero-note">{missingNote(items)}</p>}
      </div>
    </section>
  );
}

function PlaylistCard({ items }: { items: PartyTrack[] }) {
  return (
    <section class="top-card playlist-card" id="playlist" data-fold>
      <header>
        <h2>Playlist</h2>
        <span class="count">{count(items.length, "track", "tracks")}</span>
      </header>
      <ol>
        {items.map((item, index) => (
          <li
            class={item.videoId === null ? "trow is-missing" : "trow"}
            key={item.trackId}
          >
            <span class="rank">{index + 1}</span>
            <Cover seed={`${item.title} ${item.artist}`} src={item.image} />
            <div class="body">
              <span class="title">{item.title}</span>
              <span class="artist">{item.artist}</span>
            </div>
            <span class="art">{item.artist}</span>
            {item.videoId === null ? (
              <span class="tag">No YouTube link</span>
            ) : (
              <span />
            )}
          </li>
        ))}
      </ol>
      {items.length > foldRows && (
        <button class="show-all" id="show-all" type="button" data-unfold hidden>
          Show all {items.length}
        </button>
      )}
    </section>
  );
}

function ManageGroup({ data, error }: { data: GroupPageData; error?: string }) {
  const { group, friends, mine } = data;
  return (
    <details class="disclosure manage" id="manage" open={error !== undefined}>
      <summary>Manage group</summary>
      <div class="manage-body">
        <ErrorLine error={error} />
        {friends.length > 0 && (
          <form
            class="form-block"
            method="post"
            action={`/groups/${group.id}/members`}
          >
            <label class="form-label" for="add-member">
              Add one of your friends
            </label>
            <div class="field-line is-inline">
              <select class="field" id="add-member" name="user">
                {friends.map((friend) => (
                  <option value={friend.id} key={friend.id}>
                    {friend.name}
                  </option>
                ))}
              </select>
              <button class="btn is-form">Add</button>
            </div>
          </form>
        )}
        {mine && (
          <form
            class="form-block"
            method="post"
            action={`/groups/${group.id}/rename`}
          >
            <label class="form-label" for="name">
              Group name
            </label>
            <div class="field-line is-inline">
              <input
                class="field"
                id="name"
                name="name"
                type="text"
                value={group.name}
                maxlength={nameLength}
                required
                spellcheck={false}
                autocomplete="off"
              />
              <button class="btn is-form">Rename</button>
            </div>
          </form>
        )}
        <form
          class="leave-row"
          method="post"
          action={`/groups/${group.id}/leave`}
        >
          <span class="is-wide">Your plays stop feeding this blend.</span>
          <button class="btn is-danger-soft">Leave the group</button>
        </form>
      </div>
    </details>
  );
}

export function groupPage(
  user: SignedInUser,
  data: GroupPageData,
  options: { notice?: string; error?: string },
) {
  const { group, members, items } = data;
  return Page({
    title: group.name,
    user,
    nav: "groups",
    children: (
      <div class="board is-group">
        <div class="board-main">
          <BackLink href="/groups" label="Groups" />
          {options.notice !== undefined && <Notice>{options.notice}</Notice>}
          <GroupHero data={data} />
          {items.length === 0 ? (
            <a class="btn is-lg is-block" href="/settings#sources">
              Connect a source
            </a>
          ) : (
            <PlaylistCard items={items} />
          )}
        </div>
        <section class="people group-side">
          <header>
            <h2>Members</h2>
          </header>
          <div class="card">
            <ul>
              {members.map((member) => (
                <li class="prow" key={member.id}>
                  <MemberWho member={member} />
                  {member.id === group.creatorId && (
                    <span class="tag">Made the group</span>
                  )}
                </li>
              ))}
            </ul>
            <ManageGroup data={data} error={options.error} />
          </div>
        </section>
      </div>
    ),
  });
}
