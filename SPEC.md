# newsapp — v1 spec (draft 8, 2026-12-21)

"newsapp" is a working name. This is kept short on purpose: it records what
the app is for and what has been decided. How things work is in the code.

## 1. The big picture

**The problem.** Following the news through Hacker News is compulsive rather
than useful. Stories rise and fall all day, so there is always a reason to
look again; discussions are mostly arguments that have been had before; and
attention is bounced from one thing to the next with little kept. Staying
away has been tried and does not work.

**The aim.** Keep up, and be able to go deep: learn more about the world in
less time, and be done. Read, finish, move on with some satisfaction. A calm,
organised, curated experience; neither the HN front page nor a firehose.

**Who it is for.** The author first; a product for others soon after.

**How.**

1. **Calm delivery.** News comes as editions at fixed times, each finite,
   laid out in the reader's own sections, and unchanged once made. Between
   editions there is nothing new to check, and that is known in advance.
2. **Read a discussion for what it knows.** A thread becomes a short digest
   of what could not have been guessed from the title. The arguments such
   threads always have are named and set aside. Everything stays traceable
   to the comments it came from.
3. **Assurance instead of vigilance.** Nothing that matters is missed: a
   story that rises late is carried by the next edition, and the app shows
   where every front-page story stands. The reader does not have to check.
4. **Measure instead of guessing or forbidding.** Everything the reader
   does is recorded on this machine (section 7). The live front page stays one
   key away, inside the app, so that the habit is measured too. What the
   record shows decides what is built next.
5. **The subject is the unit, not the story.** A story is one event in a
   subject the reader follows. HN is one source and a late one: much that
   matters, AI news above all, reaches its front page only when it causes
   outrage. Other sources are added per subject, curated, never as a stream.
6. **From surprise to study.** When a discussion shows the reader does not
   know a subject that matters to their projects, the app answers "what is
   the best material to get up to speed on this?" and connects it to what
   was read before. Notes are kept locally and synced to histre.
7. **A bench for models.** The same thread through different models, side by
   side. Useful here for choosing one, and beyond this app for knowing the
   models.

**How we will know it works.** Fewer and shorter looks at the live front
page; editions finished; bounded time per day; and the reader's own sense of
having learned something. Not time spent in the app.

## 2. Decisions

| Topic | Decision |
| --- | --- |
| histre | Works with no account. Notes are local and sync to a histre account (not built). Costly analysis may later be done once and shared through histre.com. |
| AI | Bring your own key; the app calls the provider directly. |
| Model | DeepSeek `deepseek-flash` directly, behind a layer that makes model and provider a setting. OpenRouter for the bench. No American frontier models for now, for cost. |
| Source | Hacker News only for now; others to follow, organised by subject. |
| Delivery | Two editions a day, at times the reader sets. |
| Size | An edition takes the full list for now; filtering comes later, by other means. |
| Articles | Reader mode, with the original page one key away. |
| Offline | Everything fetched is kept; the app works from it with no connection. |
| Usage records | Every action is recorded, on this machine only. Nothing is sent anywhere. |
| Stack | Electron, Svelte 5, TypeScript, SQLite. |

Not in v1: voting or replying; sync; mobile; thread visualisations (a map of
positions was built with the first digest design and dropped with it).

## 3. Editions

- Two a day, morning and evening. The list pane shows one edition: "This
  morning", "Yesterday evening", "Friday morning". `[` and `]`, or the
  arrows, step through the last seven days. There is no list of editions and
  nothing older to scroll into.
- An edition is made once, when it falls due or the app is next opened, and
  never changes. It holds the stories posted since the edition before that
  have 50 points or more and a thread large enough to distil (40 comments
  unless changed), the most upvoted first. A story waits a few hours
  after posting, so that its discussion has formed.
- **Nothing big is missed.** A story that was small when its own edition was
  made, or whose edition was never made, is carried by a later edition once
  it has risen, and is marked with the day it is from.
- Every edition has the same sections in the same order: the reader's own
  list, set in Settings. The model only sorts stories into them; it does not
  invent sections. What fits none goes under "Elsewhere".
- The starting list of twelve was drawn from a month of HN stories (2,042
  with 40 points or more): each section holds 5% to 14% of them. AI alone is
  over a quarter, so it has three sections.
- The header shows how much has been read or skipped (`x` skips, `u` marks
  unread). Nothing on the page moves or counts up: no points, no ranks, no
  new-comment badges, no per-section tallies.
- The foot of the latest edition says when the next one is due.

### The live front page

- The app opens on the editions. A switch above the list names both places,
  Editions and Front page, and marks the one shown; `l` moves between them.
  The front page is HN's as it is now, ranked, with points and a refresh, as
  on the site.
- Each story there says where it stands: in an edition already, in line for
  the next, or too small so far. This is the assurance that looking is not
  needed.
- Each visit is recorded: how long, how many refreshes, how far down, what
  was opened, and how much of the current edition was still unread. The
  dashboard shows the tally.

### The record

One table of events, each with a kind, a time, the story it concerns and a
few details. Recorded: every open, skip, star and mark-unread, with where in
the list it was; each reading of a thread, with seconds and scroll depth in
each view; view switches, source look-ups, links followed, searches;
editions shown and made; digests made, with cost and time; front-page visits;
settings changes. Clocks stop when the window is left or nothing has been
touched for two minutes, and a reading is written every 15 seconds, so an
abrupt quit loses little.

### The dashboard

One screen (`d`) for what the record shows, by the reader's own days, over
7, 14 or 30 days: time reading in each view; how far each edition was read;
which sections are read; visits to the front page and how many opened
nothing; and what the model cost each day, split into digests made ahead,
digests made on opening, and sorting editions. Every figure is also a table.

### Proposed, not built

- A ration: an edition of a dozen, the rest as one collapsed line.
- Follow-ups: a thread already read comes back as "since you read it" when
  it gains real findings.
- A recap when an edition is finished: what was read, what to go deeper on.
- Muting and following subjects.
- Any link, not only a story in the feed, read the same way (article, and a
  digest of its discussion where one exists).
- A view with no list beside it: one story at a time, in order.

## 4. Digest

Rules for distilling a thread:

1. **Rank by what could not have been guessed.** How many people said a
   thing does not make it worth reporting, or true, so a finding shows how
   it is backed and not how many said it.
2. **A budget.** A gist of two or three sentences, at most six findings, at
   most five things to read further. A thin thread gets a short digest.
3. **Findings are knowledge**: corrections, first-hand reports and the
   patterns across them, informed explanations, facts and figures,
   workarounds. Not opinions, predictions, plans, stock advice, motives or
   what the article already says. When the story is a question put to the
   readers, the findings are its best answers from experience.
4. **Every finding says how it is backed**: first-hand, sourced or asserted.
   The app does not check facts. A specific objection is shown with it.
5. **Neutral wording.** No sarcasm, insult or guessing at motives.
6. **The usual arguments are named, not retold**: a label, one sentence, a
   count.
7. **Nothing disappears.** Everything opens its source comments; what was
   left out is counted.
8. **Each thing is said once.** The gist does not repeat a finding. A
   comment counts in one place: a finding before a usual argument, a usual
   argument before the rest. A usual argument has three comments or more.

The app validates the model's answer before showing it: cited comments must
exist, and links are read from the comments, never taken from the model.
Rule 8 is enforced here too, and on stored digests when they are read.

**The reader should not wait for a digest.** Every unread story of an
edition is distilled as soon as the edition is made or shown, ten threads
at a time, in the order they are listed; so are the top stories of the front
page when the reader looks at it. The edition says how many digests are
ready while this runs, and why if it stopped. A thread opened without a
digest is distilled then. Settings choose how much is made ahead (the whole edition,
only the next story, or nothing), how many front-page stories, and how many
threads at once. The model thinks at its highest setting unless changed.

Only threads above a size threshold are distilled (40 comments unless
changed). A thread under it opens on its comments, which are quicker to read
than a digest of them; it can still be distilled by hand. A **daily budget**
stops all model requests once the last 24 hours have cost the set amount;
distilling ahead stops at four fifths of it, so that a thread the reader
opens can still be distilled. Every request is recorded with what set it
off, so the dashboard can show what distilling ahead costs and how many of
those digests were opened.

## 5. Reading

- Three views of a thread, one key each: digest, original comments, article.
- Original: the whole tree, collapsible, with new comments marked and each
  comment labelled by the finding or usual argument it belongs to.
- Article: extracted reader mode. A site that refuses a plain request is
  loaded in a hidden browser window and extracted from that. The original
  page opens inside the app in an isolated view.
- The whole page of every article is kept (HTML only), from the fetch, the
  hidden window, or the reader's own visit, for later processing.
- Search over everything kept: titles, comments, articles, digests. A
  separate mode searches all of HN.
- Keyboard first; light and dark; one text size, which scales the whole
  window (the menu's size commands and the setting are the same thing).

## 6. Offline

With no connection the app shows what it holds: every day's edition already
made, every thread, digest, article and page already fetched, and search.
What needs the network says so plainly and is picked up again when the
connection returns: making an edition, distilling, a thread or article not
yet fetched. A failed fetch never replaces something already held.

## 7. Architecture

- **Main process**: windows, the key in the keychain, the views that load
  remote pages.
- **Data process**: the SQLite database, all network requests, extraction,
  model calls. It knows nothing of the reader's time zone; days are handed to
  it as UTC ranges.
- **Renderer**: the UI, sandboxed, with no network or disk access of its own.
- HN lists and items come from the Firebase API; whole threads and a past
  day's stories from Algolia.

## 8. Security

- Comment and article HTML is sanitised to an allow-list before it is stored
  or drawn.
- Remote pages run only in an isolated in-memory session with no path to the
  app, no permissions, and no access to the reader's own network.
- The key is encrypted with the OS keychain and never reaches the renderer.
- Distilling sends a thread's public text and the article text to the model
  provider, and nothing else.
- **Open risk:** a page saved while the reader is signed in to a site can
  hold account-only content, and its article text would be sent to the model.
- No telemetry. The record of the reader's actions stays in the local
  database.

## 9. State of the build

Built: sections 3 to 6 except what is marked proposed, a settings panel
(key, edition times, distilling, budget, text size), the dashboard, and
`tools/ctl.mjs` for driving the running app from a script (see
`README.md`).

Not built, or not good enough yet:

- Digest quality has been read on a handful of threads only. There is no
  saved set of threads, and no way to run one thread through two models.
- Nothing yet acts on the record; the dashboard only shows it.
- A subject that runs over several editions is not connected across them.
  In the month studied, eight running stories (a maths proof, a cryptography
  scare, one company's scandal) made up at least 9% of all stories, each
  spread over one to three weeks. Sections do not show this; subjects would.
- Stories are sorted by title alone, and about a quarter of titles do not
  settle the section. The article's opening would.
- Sources other than HN; reading material for a subject; notes.
- A thread too large for one request is refused, not split.
- Storage has no cap and nothing shows that a page is saved.
- Memory is about 490 MB; the aim was 300 MB.
- histre sync; the model bench; packaging, signing and updates.

## 10. Open questions

- **Q1. Sources.** Which ones, for which subjects, and who curates them: the
  reader by hand, or the app proposing and the reader approving.
- **Q2. Distribution.** Signed builds with auto-update, or manual downloads.
  Others are meant to use it within weeks, so this is close.
- **Q3. Product.** Name; free or paid; open or closed; histre product or its
  own brand.
- **Q4. histre sync.** What a note is here, and what histre needs to accept
  it (an API for notes exists; the shape of shared analysis does not).
- **Q5. Shared analysis.** When several readers distil the same thread with
  their own keys, what is shared through histre.com, and who may read it.
- **Q6. The record and other readers.** It stays local. Whether a reader may
  choose to share it, once the app has other users.
