# Orchestration playbook

Part of the 3D toolset replan. Written 2026-11-13 by the orchestrator, for the orchestrator. It is how the packages in `work-packages.md` are run. If a later session picks this up cold: read `README.md`, `targets.md`, `architecture.md`, `migration-map.md`, `work-packages.md`, then this.

## 1. Roles

- The orchestrator (main session) plans, writes briefs, merges, opens every render, uses every tool by hand, judges against the owner's pictures, reports to the owner. It does not write product code.
- Subagents implement. One package, one agent, one worktree, one branch.
- The owner decides taste and product questions and accepts or rejects proofs.

## 2. Standing rules from the owner

- Nothing starts until the owner says "launch" (2026-11-13).
- Work agents run on Opus 5.5 at low effort. Fable 5.2 is kept for tester rounds.
- Agents run only the tests for what they changed. Never the full suite, not before a push or a release either (owner, 2026-11-13: "only the tests of what was changed, otherwise it will take way too long to complete the full plan").
- The model is judged first, from every rotation, against every source view. Scene comes never or last.
- No test round and no MCP rebuild until the tools are proven able to reach the targets.
- The target comes first (owner, 2026-11-13). Run time, size, dependencies, native code and model files are accepted when they buy fidelity. Everything is inside our MCP: no brief may make the product need an application the user installs, and a job no library covers is implemented by us. A result is never rejected for being slow; it is rejected for not matching the picture.
- Use what exists: before a brief asks for an algorithm, check `technology.md`. The orchestrator researches the craft and the technology itself (web research by small-model agents, then its own hands-on trial) instead of waiting for the owner to name a technique.
- Reference pictures are private benchmarks: outputs only under `C:\dev-overflow\claude-tmp\`, the folders `low-poly-reference` and `original-reference` never committed, committed text never names the product, maker or game the reference art comes from (open-source libraries and tools are named freely). Reference pictures never leave this machine.
- Ask before publishing or pushing anything public. Nothing has been pushed.
- Git identity for every commit, merge and tag: `KelpHect <kellhect@gmail.com>` (the global config). Never pass an identity on the command line or by environment. Commit only files changed, by path.

## 3. Cutting a package

A package is ready to hand over only if its brief can state all of these:

1. Goal in one sentence, and which rows of `targets.md` it serves.
2. The layer or tool it belongs to in `architecture.md`. If it has no place there, the design is changed first, not the code.
3. Exact reading list: sections of the plan files and the survey file for its area.
4. What it may touch (folders) and what it must not (the frozen `art_model` pipeline, the other zone, parked areas, other packages' folders).
5. The proof: what is built, from which angles it is rendered, what numbers are reported.
6. Its tests: new test files; which existing files cover what it ports; the guards.
7. Done criteria and the report format.

Size: one layer piece or one tool piece. If a brief needs more than about seven numbered items, split it. The last batch showed that agents stop at their context limit with the list half done; a short list finished beats a long list abandoned.

## 4. The brief template

```
Read C:\dev-overflow\claude-tmp\briefs\rules.md first and follow it (identity, commits by path,
timeouts, background jobs with a log, targeted tests only, never touch ~/.agent-art, no push,
no merge into the integration branch).

Read, in this order: <plan sections>, <survey file>.

Worktree: git checkout -b wp/<id>-<slug> next/core3d

Goal: <one sentence>. Serves targets.md rows <ids>.
Place in the design: <layer / tool>.

May touch: <folders>. Must not touch: the released art_model code (src/modelops.js, src/model3d.js
and what they load); anything in the 2D zone; <other packages' folders>.
Zone rule: files under src/core3d and src/tools3d import only src/base and each other.
Porting: the archive is branch next/3d (read with git show next/3d:<path>; never merge it,
never check it out in this worktree). Port the idea onto the kernel with regions and a test;
do not copy a file across as it is. Say in the report what you took and from where.

List (in order; each item: failing test first, then the code, then a render you open):
1. ...

Proof: <what to build>, rendered in the neutral studio as <sheet>, numbers: <...>.
Look at your own renders. Say plainly what is still wrong in them.

Tests to run: <files>. Guards: quality, tokens, style, llms, the import-boundary test,
the pixel-output hash test.

Report: per item done / partly / not done with its test and numbers; call shapes added;
what in the proof falls short; files run with counts. Handover at the top of
docs/plans/evidence/<id>/notes.md. At about 60% context: stop adding scope, commit, report.
```

## 5. Running packages

- Parallel only when folders do not overlap. Packages in one phase that share the kernel run one after another.
- Each agent merges the integration branch into its branch before its final report.
- While agents run, the orchestrator does not poll; it prepares the next briefs or uses a finished tool by hand.
- An interrupted agent is resumed by message, not restarted.

## 6. Accepting a package

In this order, every time:

1. Read the report. Anything "partly" or "not done" goes into the open-items list (section 9) at once.
2. Open the proof renders. Not opened means not reported.
3. Use the new calls by hand through the tool bridge, in a temporary home (`AGENT_ART_HOME` under `C:\dev-overflow\claude-tmp\`), on a piece of a real target. Note every place where the call was awkward, the reply buried the important fact, or the picture was not readable. These are defects, same weight as a failing test.
4. Check commit identities (`git log --format='%an <%ae> | %cn <%ce>'`) and a dry-run merge (`git merge-tree --write-tree --name-only`).
5. Clean: merge with `--no-ff` and the orchestrator's trailer. Conflicts: a small integration package, never a hand fix of code by the orchestrator.
6. Run the guards on the integration branch.
7. Tell the owner: what the proof shows, what is still wrong, without the agent's own rating.

## 7. Phase gates

A phase ends with its proof in `work-packages.md`. The orchestrator:

- builds or completes the proof asset itself where the phase says "by hand";
- makes the judging sheet: every source view beside the model from the matching angle, plus the remaining rotations;
- lists every difference as a finding. Anything short of the target is a finding, however small;
- turns findings into packages of the same phase. The next phase starts only when the findings that belong to this phase's tools are closed, or the owner says to move on.

The owner sees every phase proof.

## 8. Things that went wrong before, and the guard against each

| Before | Guard now |
|---|---|
| Options bolted onto one tool with no design | A package must name its place in `architecture.md`; otherwise the design changes first |
| Second and third implementations of one idea | Before a brief is written, check the survey's Duplicates section; a package ports or replaces, it does not add beside |
| Long lists abandoned at the context limit | Short briefs; one layer piece each |
| Help examples nobody looked at | Every worked example is built and rendered by a test, and by the orchestrator once |
| Judged on one camera and on the scene | Judging sheet from every source view; neutral studio only |
| Reports relayed with the agent's own rating | The orchestrator opens the renders and writes its own findings |
| Fixing what was about to be dropped | Dropped and parked areas get no fixes; a failing test there is removed with the area |
| Testers without the current tools | The MCP rebuild and the owner's restart come before any tester round, and only after the gates |
| 2D and 3D entangled | Zones with one-way imports and a boundary test |
| Full-suite runs eating the time | Targeted tests only |

## 9. Records the orchestrator keeps

- `docs/plans/3d-replan/status.md`: created at resume; one line per package (state, branch, merge commit, open items); the current phase; the findings of each phase proof. It is the first file a new session reads after the plan.
- `docs/plans/evidence/<id>/`: each package's handover and renders.
- Private judging sheets: `C:\dev-overflow\claude-tmp\replan\proofs\<phase>\`.
- Memory: only durable owner decisions.

## 10. First actions on "resume"

1. Delete the pause memory. Re-read this folder, `repo-decisions.md` first.
2. The owner's questions are answered (`README.md` section 7) except where environments sit in the order; that does not block anything before phase 9.
3. P0.1 is already done (2026-11-13): the archive tag `archive/next-3d-2026-11-13` exists at the tip of `next/3d`; `next/core3d` is cut from `main` and holds this folder, committed; its worktree is `.claude/worktrees/core3d`. The copy of this folder in the `next/3d` checkout is untracked and may be stale: the committed one on `next/core3d` is the source. What remains of P0.1: the git-ignored `evidence/` folder. The scratch trials behind `technology.md` are in `C:\dev-overflow\claude-tmp\replan\trial-kernel\` (scripts and logs; reusable by P0.5 and P0.7).
4. The MCP registration points at the main checkout's working tree. Do not switch that checkout's branch while the owner may be using the tools; do the new line's work in worktrees.
5. Write and start P0.2, P0.4, P0.5, P0.7, P0.8, P0.9 in parallel (different folders); P0.3 and P0.6 after P0.2. Ask the owner to put the four structure pictures into the private reference folder.
6. While they run, write the phase 1 briefs.
