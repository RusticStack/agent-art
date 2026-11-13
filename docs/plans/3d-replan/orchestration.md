# Orchestration playbook

Part of the 3D toolset replan. Written 2026-11-13 by the orchestrator, for the orchestrator. It is how the packages in `work-packages.md` are run. If a later session picks this up cold: read `README.md`, then `status.md` if it exists, then the rest in the README's reading order, ending here. This folder on branch `next/core3d` is the only plan; anything older (the plan files on the archive branch, briefs written before 2026-11-13) is not followed.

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

Tests to run: <files>. Guards, only when the change can trip them: test/quality.test.js,
test/tokens.test.js, test/llms.test.js (tool descriptions, help, docs), and the
import-boundary test once P0.2 has added it.

Report: per item done / partly / not done with its test and numbers; call shapes added;
what in the proof falls short; files run with counts. Handover note committed as
docs/plans/3d-replan/handover/<id>.md; renders in the git-ignored evidence/<id>/ folder.
At about 60% context: stop adding scope, commit, report.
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

- `docs/plans/3d-replan/status.md`: created at launch; one line per package (state, branch, merge commit, open items); the current phase; the findings of each phase proof. It is the first file a new session reads after the README.
- `docs/plans/3d-replan/handover/<id>.md`: each package's handover note, committed.
- `evidence/<id>/` at the repository root, git-ignored: each package's renders (`repo-decisions.md` W7).
- Private judging sheets: `C:\dev-overflow\claude-tmp\replan\proofs\<phase>\`.
- Memory: only durable owner decisions.

## 10. First actions on "launch"

1. Rewrite the pause memory to say development is running. Re-read this folder in the README's order.
2. Every owner question is answered (`README.md` section 7). Nothing blocks.
3. P0.1 is done except one line: add `evidence/` to `.gitignore` on `next/core3d`. The archive tag `archive/next-3d-2026-11-13` is at the tip of `next/3d`; `next/core3d` is cut from `main` and holds this folder; its worktree is `.claude/worktrees/core3d`. That is the only copy of the plan. The scratch trials behind `technology.md` are in `C:\dev-overflow\claude-tmp\replan\trial-kernel\` (scripts and logs; reusable by P0.5 and P0.7).
4. The MCP registration points at the main checkout's working tree, which sits on the archive branch `next/3d`. Do not switch that checkout's branch while the owner may be using the tools; do the new line's work in worktrees. The old plan files visible in that checkout (`docs/plans/3d-fidelity.md`, `3d-fidelity-status.md`, `3d-known-limits.md`, `briefs/`, `spikes/`, `evidence/`) belong to the archive and are not followed.
5. Create `status.md`. Write the briefs from the template in section 4 and start P0.2, P0.4, P0.5, P0.7, P0.9, P0.11, P0.12 in parallel (different folders). Then, as each merges: P0.3 and P0.6 after P0.2; P0.8 and P0.14 after P0.11; P0.13 after P0.11 and P0.12; P0.10 after P0.5 and P0.7; P0.15 after P0.9 and P0.14 (`work-packages.md`, "Order").
6. While they run, write the briefs for P1.1 to P1.4. The briefs that build on a slice are written only after the orchestrator has opened that slice beside its picture (`work-packages.md`, "Gate of phase 0").
7. For P0.12, run the weak-model pass yourself once the package is merged: one agent on the weakest model, the same five parts, through the package's command.

The shared rules file for agents, `C:\dev-overflow\claude-tmp\briefs\rules.md`, was rewritten for the new line on 2026-11-13. The briefs of the archived line are in `C:\dev-overflow\claude-tmp\briefs\archive-pre-replan\` and are not used. The tester brief for round six is written new in phase 10.
