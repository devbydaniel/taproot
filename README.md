# Taproot

A self-hosted outliner for notes, a journal and tasks. Everything is a bullet, bullets link to pages with `[[wiki links]]`, and every page shows what links to it.

One container, one SQLite file, one user.

![A page with an outline and its tasks](docs/screenshots/page.png)

- **Outline:** nest bullets as deep as you like, fold them, drag them, and click a bullet's dot to open it as a page of its own.
- **Links:** `[[Page]]`, `#tag` and `#[[two words]]` link to a page and create it if it doesn't exist. Type `((` to show another bullet's text inline.
- **Journal:** one page per day.
- **Tasks:** start a bullet with `TODO`. Give it a date, a time or a repeat rule, and see all tasks in one list or in the calendar.
- **More than text:** `/draw` inserts an Excalidraw drawing, `/write` a Markdown document.
- **Offline:** installs as an app. Pages you have visited stay readable offline, and edits sync when you're back.
- **Chats with an AI agent:** start a chat under any bullet, and the agent knows what it's about, because it gets the page title and all parent bullets as context. [How chats work](#chats). You need to run the agent yourself.
- **Agent API:** AI agents can also read and write your notes over HTTP.
- **In the terminal:** add notes and browse references with [`tap`](#terminal).

![A chat under a bullet, with its place in the outline as context](docs/screenshots/chat.png)

<details>
<summary>More screenshots</summary>

![Linked references: every bullet that mentions the page](docs/screenshots/refs.png)
![All open tasks](docs/screenshots/tasks.png)
![The calendar](docs/screenshots/calendar.png)

</details>

## Install

You need Docker with Compose. The image runs on amd64 and arm64, for example a Raspberry Pi with a 64-bit system.

1. Create a folder with this `compose.yaml`:

   ```yaml
   services:
     taproot:
       image: ghcr.io/devbydaniel/taproot:latest
       restart: unless-stopped
       ports:
         - '3000:3000'
       environment:
         TAPROOT_PASSWORD: ${TAPROOT_PASSWORD:?set a password in .env}
         TAPROOT_API_TOKEN: ${TAPROOT_API_TOKEN:-}
         TAPROOT_TIME_ZONE: ${TAPROOT_TIME_ZONE:-UTC}
       volumes:
         - taproot-data:/data

   volumes:
     taproot-data:
   ```

2. Put your settings into a file named `.env` next to it. Keep the single quotes.

   ```bash
   TAPROOT_PASSWORD='choose a long password'
   TAPROOT_TIME_ZONE='Europe/Berlin'
   ```

3. Start it and open http://localhost:3000:

   ```bash
   docker compose up -d
   ```

Before you open Taproot to the internet, put it behind [https](#https-and-reverse-proxies).

### Update

[Back up](#back-up-and-restore) first: a new version may change the database, and an older version can't be relied on to read it afterwards.

```bash
docker compose pull
docker compose up -d
```

### Settings

| Variable            | Default |                                                                                                                                             |
| ------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `TAPROOT_PASSWORD`  | none    | Turns on the login. **Without it, anyone who can reach the server can read and change everything.**                                         |
| `TAPROOT_API_TOKEN` | none    | Lets agents use the [API](#agent-api). At least 16 characters, e.g. from `openssl rand -hex 32`.                                            |
| `TAPROOT_TIME_ZONE` | `UTC`   | An IANA name such as `America/New_York`. Decides what "today" means to agents and the calendar sync. The app uses your browser's time zone. |

The optional [Google Calendar](#google-calendar) and [chat](#set-up-chats) settings are below.

### Login

- A login lasts until you log out or don't use it for 30 days. Changing the password logs out every browser.
- Logging out removes the notes stored on that device. Edits that haven't synced yet are kept and sent after the next login.
- After ten wrong passwords within five minutes, nobody can log in until the five minutes are over. Browsers that are already logged in carry on.

There is one password and no user accounts. For single sign-on or a second factor, put a proxy such as Authelia in front.

### https and reverse proxies

Over plain http your password travels unencrypted, and browsers don't allow installing the app or opening it offline. With [Caddy](https://caddyserver.com) on the same machine, https takes three lines:

```
notes.example.com {
	reverse_proxy localhost:3000
}
```

Then change the port in `compose.yaml` to `'127.0.0.1:3000:3000'`, so Taproot is only reachable through the proxy.

Other proxies have to forward WebSockets on `/ws` and keep the `Host` header, or send `X-Forwarded-Host`. For nginx:

```nginx
location / {
	proxy_pass http://localhost:3000;
	proxy_http_version 1.1;
	proxy_set_header Upgrade $http_upgrade;
	proxy_set_header Connection "upgrade";
	proxy_set_header Host $http_host;
	proxy_set_header X-Forwarded-Proto $scheme;
}
```

If the app stays "Offline" although it loads, one of these is missing.

## Back up and restore

Everything is in one SQLite database in the `taproot-data` volume. Don't just copy `taproot.db` while Taproot runs: the latest changes are in a second file, and the copy would miss them. This makes a complete copy without stopping it:

```bash
docker compose exec taproot node -e "require('better-sqlite3')('/data/taproot.db').exec(\"VACUUM INTO '/data/backup.db'\")"
docker compose cp taproot:/data/backup.db ./taproot-backup.db
docker compose exec taproot rm /data/backup.db
```

To restore it, on the same or a new server:

```bash
docker compose down
docker compose run --rm taproot sh -c 'rm -f /data/taproot.db*'
docker compose up --no-start
docker compose cp ./taproot-backup.db taproot:/data/taproot.db
docker compose up -d
```

This replaces everything in Taproot with the backup.

There is no Markdown export yet.

## Using it

| Key                              | Does                                                    |
| -------------------------------- | ------------------------------------------------------- |
| `Enter`                          | new bullet; on an empty one, outdent                    |
| `Tab` / `Shift-Tab`              | indent / outdent                                        |
| `Cmd-↑` / `Cmd-↓`                | fold / unfold                                           |
| `Cmd-Enter`                      | plain → `TODO` → `DONE` → plain                         |
| `Alt-↑` / `Alt-↓`                | move the date under the cursor by a day                 |
| `Cmd-K`                          | find or create a page, and actions for the current view |
| `Cmd-J`                          | journal                                                 |
| `Cmd-1` … `Cmd-5`                | journal, pages, tasks, calendar, chats                  |
| `Shift`-click on a link or a dot | open it in the side pane                                |

On Windows and Linux, use `Ctrl` instead of `Cmd`.

### Tasks

A bullet is a task when it starts with one of these words. Click the label to change it.

|        |                          |
| ------ | ------------------------ |
| `TODO` | to do                    |
| `NEXT` | to do next               |
| `WAIT` | waiting for someone else |
| `MAYB` | maybe one day            |
| `DONE` | done                     |
| `DROP` | decided against          |

Schedule a task by linking a day, and add a time or a repeat rule in angle brackets:

```
TODO Dentist [[2027-01-12]] <08:30-09:30>
TODO Water the plants [[2027-01-02]] <every 3 days>
TODO Pay the rent [[2027-02-01]] <every month on the 1st>
```

Completing a repeating task creates the next one. Rules can be `every day`, `every 2 weeks`, `every friday`, `every weekday` or `every 3 months on the 15th`.

## Chats

A chat is a bullet in your outline. Type `/chat` in a bullet, and the conversation opens next to your notes. The chat stays where you started it, so you find it again next to what it was about.

**Where you put the chat decides what the agent knows.** With each message, it gets the title of the page and every bullet above the chat, from the outermost to its direct parent. Take this outline on the page "Kitchen renovation":

```
- Budget
  - Cabinets 6,200
- Open questions
  - Does the drain have enough fall on the new wall?
    - (chat) How much fall does it need?
  - Induction needs its own circuit, ask [[Sam]]
```

Along with your question, the agent receives:

```
The Taproot page this chat is on:
Kitchen renovation (page id Yd35fC26…)

The bullets above this chat in the page's outline, outermost first:
- Open questions
  - Does the drain have enough fall on the new wall?
```

So you can ask "How much fall does it need?" without explaining what "it" is. The chat shows this context below its title.

- **Only the parents are sent.** The other bullets on the page, here the budget and the induction question, are not. If the agent should know something from the start, put it in a parent bullet or in your message.
- **The agent can look up the rest itself** if you give it access to the [agent API](#agent-api). Links in the parent bullets tell it which pages to read.
- **The context is always current.** Move the chat or edit its parents, and the agent knows with your next message. A message you send while it is still working doesn't update the context.
- **A chat at the top level** of a page only gets the page title. "New chat" on the Chats page starts one on today's journal page.

You don't have to wait for an answer: the agent keeps working when you close the chat, and the sidebar shows which chats are running or have a new reply. You can send more messages while it works, or stop it.

### Set up chats

Taproot doesn't include an agent. It connects to any agent that speaks [AG-UI](https://docs.ag-ui.com), an open protocol that many agent frameworks support. Set its address under `environment` in `compose.yaml` and restart:

| Variable              |                                                   |
| --------------------- | ------------------------------------------------- |
| `TAPROOT_AGENT_URL`   | the agent's AG-UI endpoint                        |
| `TAPROOT_AGENT_TOKEN` | optional, sent as `Authorization: Bearer <token>` |

Until then, the composer says that chat isn't configured.

Taproot is built to work with [agentqueue](https://github.com/devbydaniel/agentqueue-v2), which runs a coding agent on your own server. The agent can run commands on that machine, so only give people you trust access to your Taproot. Add a trigger to agentqueue's `triggers.yaml`:

```yaml
triggers:
  - name: assistant
    type: ag-ui
    token: ${ASSISTANT_AG_UI_TOKEN} # the same value as TAPROOT_AGENT_TOKEN
    cwd: ~/agents/assistant # the folder the agent works in
```

Its address is then `http://agentqueue:3000/ag-ui/assistant`, with the host and port where Taproot reaches agentqueue.

Some things go beyond AG-UI and depend on the agent:

|                                 | agentqueue                         | other agents                           |
| ------------------------------- | ---------------------------------- | -------------------------------------- |
| You write while the agent works | it reads the message along the way | your message waits for the answer      |
| You press Stop                  | the agent stops                    | the connection closes                  |
| Taproot restarts mid-answer     | the answer continues               | the rest is lost, and you can retry it |

If you used chats up to version 0.32, replace the `TAPROOT_AGENTQUEUE_…` variables with these two, and agentqueue's `taproot` trigger with an `ag-ui` one. Your chats stay, and the agent gets their earlier messages.

## Agent API

Agents work with pages by title, over plain HTTP. The API describes itself at `/api/agent/openapi.json`; a good first request is `/overview`.

```bash
curl -H "Authorization: Bearer $TAPROOT_API_TOKEN" http://localhost:3000/api/agent/overview

curl -H "Authorization: Bearer $TAPROOT_API_TOKEN" -H 'Content-Type: application/json' \
  -d '{"date": "today", "blocks": [{"text": "Hello from an agent"}]}' \
  http://localhost:3000/api/agent/blocks
```

The token gives full read and write access to your notes, but only through this API. If you set a password but no token, agents have no access.

## Terminal

`tap` adds notes and looks things up without leaving the terminal.

```bash
tap add 'Call with [[Paul]]'         # a note on today's page
tap add -u 'wants the summary first' # nested under it
tap add -uu 'one page at most'       # one level deeper
tap add -p Homelab 'Order a disk'    # on another page

tap today
tap refs Paul --with 'Kitchen renovation' --since 2026-12-01
tap tasks --state WAIT
tap search roadmap
```

`tap --help` lists everything. To add several notes at once, pipe in an indented list: `pbpaste | tap add -`.

With `-i`, `today`, `refs`, `tasks` and `search` open a split screen: a list you narrow by typing, and the selected bullet with its parents and everything below it.

| Key      | Does                                                  |
| -------- | ----------------------------------------------------- |
| `Enter`  | go to what the bullet links to and what references it |
| `Esc`    | back to the previous list                             |
| `Ctrl-X` | complete a task, or reopen it                         |
| `Ctrl-F` | show only bullets that link to a page you pick        |
| `Ctrl-C` | quit                                                  |

Without a connection, notes are saved on your computer. The next `tap` command sends them to the page of the day you wrote them.

### Install it

```bash
brew install devbydaniel/tap/taproot
```

Without Homebrew, download `tap.mjs` from the [latest release](https://github.com/devbydaniel/taproot/releases/latest), make it executable and put it in your `PATH` as `tap`. It needs Node 24 or later, and [fzf](https://github.com/junegunn/fzf) for `-i`.

Then tell it where your Taproot is, for example in `~/.zshrc`:

```bash
export TAPROOT_URL='https://notes.example.com'
export TAPROOT_API_TOKEN='…'  # the same value as on the server
alias tap='noglob tap'        # zsh: lets you write [[Paul]] without quotes
```

`tap` and the server are released together. Update the server first, because sending notes relies on the version `tap` came with.

## Google Calendar

The calendar can show the events of one Google calendar next to your tasks. Taproot only reads them.

1. In the [Google Cloud console](https://console.cloud.google.com), enable the Google Calendar API and create an OAuth client of type "Desktop app".
2. Create a refresh token. This needs Node 24 or later and a copy of this repository, on a computer with a browser:

   ```bash
   npm install
   TAPROOT_GOOGLE_CLIENT_ID='…' TAPROOT_GOOGLE_CLIENT_SECRET='…' npm run calendar:token -w server
   ```

3. Add these to `environment` in `compose.yaml` and restart:

   | Variable                       |                                         |
   | ------------------------------ | --------------------------------------- |
   | `TAPROOT_GOOGLE_CLIENT_ID`     | from step 1                             |
   | `TAPROOT_GOOGLE_CLIENT_SECRET` | from step 1                             |
   | `TAPROOT_GOOGLE_REFRESH_TOKEN` | from step 2                             |
   | `TAPROOT_GOOGLE_CALENDAR_ID`   | optional, your main calendar by default |

Taproot syncs every five minutes, from a week ago to eight weeks ahead. It stores each event's title, times, status and links, not its description or guests.

## What leaves your server

Taproot has no telemetry. The server only contacts Google and your agent, and only if you set them up. Your browser loads the icons of websites you link to from those websites, and YouTube's player when you open a video preview.

## Development

A TypeScript monorepo: React and CodeMirror in `client/`, Hono and SQLite (Drizzle) in `server/`, the terminal client in `cli/`, the logic they share in `shared/`. Needs Node 24 or later.

```bash
npm install
npm run dev     # app on http://localhost:5173, server on :3000
npm run check   # formatting, lint, types, duplication, dead code, tests
```

The development database is `data/taproot.db`. To run a production build without Docker, use `npm run build` and `npm start`.

Every change is a small operation that can safely be applied twice, which is what makes offline editing and live updates work. [CLAUDE.md](CLAUDE.md) explains this, the code layout and the rules to follow when changing it.

## License

[MIT](LICENSE)
