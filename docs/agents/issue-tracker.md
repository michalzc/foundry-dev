# Issue tracker: Backlog.md

Tasks and specs are Markdown files in `backlog/`, managed with the `backlog`
command from the development shell. Code and pull requests are on GitHub
(`michalzc/foundry-dev`), managed with `gh`.

Run `backlog agent-instructions` first. Its guides cover creating, executing and
finishing tasks. This page adds only what is specific to this project.

Commit task changes together with the work they describe. The repository is also
a project of the workspace in `../foundry-projects-workspace`. Dependencies work
only within one project, so read the description for blockers in other projects.
Workspace docs referenced as `Workspace .::doc-N` in a task description live in
`../foundry-projects-workspace/backlog/docs/`; read `doc-N` there with
`backlog --project . doc view doc-N`.

## Branches

Before changing code for a task, create a topic branch from `master`, named after
the task, for example `feature/fd-N-<slug>` or `fix/fd-N-<slug>`. Commit the code
and task changes together on that branch; keep `master` for merged work.

## Numbers

Write `FD-N` for a task. `#N` is a GitHub pull request.

## Pull requests

- Name the tasks a pull request delivers in its body, as `FD-N`.
- Open it with `gh pr create --base master --title "..." --body-file FILE`.

## Skill conventions

- "Publish to the issue tracker" means create a task: acceptance criteria in
  `--ac`, blockers in `--dep`, and a label from [triage-labels.md](triage-labels.md).
- A ticket whose result relies on Foundry's own behaviour, such as an example for
  consumers, gets an acceptance criterion for a run in a live development world: the
  checks here use fakes, which share the author's assumptions.
- "Fetch the relevant ticket" means `backlog task view FD-N`.
- "Close the ticket" means set it to Done on the topic branch, so it reaches
  `master` with the work.

Single-quote text that contains backticks, and use real newlines in multi-line
values.

## Wayfinding operations

Used by `/wayfinder`.

- **Map**: one task labelled `wayfinder:map`, holding Notes, Decisions-so-far and Fog.
- **Child**: one task per ticket, created with `-p <map>` and labelled
  `wayfinder:<type>` (`research`, `prototype`, `grilling` or `task`).
- **Blocking**: `--dep`. A ticket is unblocked when every dependency is Done.
- **Frontier**: the first unassigned child in map order that
  `backlog task list --ready --parent <map>` lists.
- **Claim**: `backlog task edit FD-N -s "In Progress" -a @name`, before any work.
- **Resolve**: set the child to Done with the answer in `--final-summary`, then add
  a pointer with the gist and its ID to the map's Decisions-so-far.
