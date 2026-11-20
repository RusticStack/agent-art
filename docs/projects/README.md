# Project folders

One Agent Art workspace can hold many stores: one per repository or game folder. A store keeps its own canvases, models, audio, graph, review notes and trash, so two games never see each other's assets. Without a config file nothing changes: every tool uses the flat workspace (`~/.agent-art`, or `--home` / `AGENT_ART_HOME`), exactly as before.

## Layout

```
<workspace>/                 the flat home (unbound sessions)
<workspace>/spaces/<name>/   one store per project, the same layout inside
<workspace>/library/         skeletons, clips, skins: shared by every store
```

## Binding a folder

Put `.agent-art.json` in the folder and commit it with the repository:

```json
{ "version": 1, "project": "my-game" }
```

The name is `[a-z0-9][a-z0-9._-]{0,63}`. Or let the tool write it: `agent-art project use my-game` in the folder, or `art_project {action:"use", name:"my-game"}` from an agent.

Which store a session uses, first match wins:

1. `--project <name>` or `AGENT_ART_PROJECT` (names the store, no file needed)
2. `--dir <folder>` as the start folder
3. `CLAUDE_PROJECT_DIR` as the start folder (MCP only)
4. the current folder

From the start folder, the nearest `.agent-art.json` walking up decides. A worktree inside a repository finds the repository's file unless it has its own.

The MCP server binds once, at the first tool call. If the file is edited later, the next reply carries one line (`project: config now names X; still bound to Y; art_project use X to switch`); the session never rebinds silently. The CLI reads the config on every call.

A bad file (bad JSON, another version, a bad name) refuses every tool except `art_project where` and `use`. It never falls back to the flat home.

## Checking and switching

| call | what it does |
| --- | --- |
| `art_project {action:"where"}` | project, store, start folder and the rule that chose it, config file, error |
| `art_project {action:"use", name}` | writes `.agent-art.json` in the start folder and rebinds; `name:"(home)"` removes the file |
| `agent-art project where` | the same from the CLI (`--dir DIR` to ask about another folder) |
| `agent-art project use <name>` / `(home)` | the same from the CLI |

## Reaching another store

Every tool acts on the bound store only. These calls reach outside it, and each one copies; nothing is linked live.

- `art_list {scope:"all"}`: every store with its counts of canvases, models, audio and projects, read from folder listings. No asset file is opened.
- `art_project {action:"import", from:"<store>"|"(home)", names:[...]}`: copies the named assets and what they need (the graph closure: project, palette, model textures, `depends_on`, ...), with their graph edges, tags, notes and review notes. A name that already exists in this store refuses the whole call; a dependency that exists is kept and listed.
- Adopt, to move an existing flat-home project into the store:
  - `art_project {action:"use", name, adopt:true}` (or `agent-art project use <name> --adopt`) returns the plan: what moves, what is copied and why, clashes. Nothing changes.
  - `art_project {action:"use", name, adopt:true, plan_id, confirm:true}` (or `--adopt --apply <plan_id>`) moves it. An asset that something outside the project uses is copied, not moved. The moved originals go to the flat home's trash, so `art_cleanup restore` there undoes it.

An `art_project` inside a store (`create`, `info`, ...) is still what it always was: a group of canvases with a shared palette and style notes. The store is the folder.

## Web UI

The top bar has a store picker: `(home)` and every store under `spaces/`. A store's page is `/?project=<name>`; it fetches only that store, and live events come only from it. `art_open_ui` from a bound session opens its store's page. The picker is hidden while the workspace has no stores and the page is unbound.

## CLI

```sh
agent-art tool art_list '{}' --project my-game   # one call in a named store
agent-art op info '{"name":"hero"}' --dir ../game   # bind as if started in ../game
agent-art project where
agent-art project use my-game [--dir DIR]
agent-art project use my-game --adopt [--apply PLAN]
```
