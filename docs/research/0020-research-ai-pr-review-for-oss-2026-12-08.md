# Research: automatic AI review of agent PRs on a public repo

Fetched 2026-12-08. Scope: how to get an AI review on every agent PR in `mimukit/saasaloy` within the CodeRabbit open-source plan, and what else could do the job. Research only: no config or workflow change is part of this doc.

## Recommendation

Keep CodeRabbit on the open-source plan and add one small workflow that posts `@coderabbitai full review` on each new same-repo PR, using a fine-grained personal access token of the owner. Cost: $0. Add `!docs/wiki/generated/**` to `path_filters` and set `auto_incremental_review: false`, so one review per PR stays inside the hourly limit and the file cap.

The reason is the star gate. CodeRabbit's plans page says: "For public repositories with less than 10 stars, CodeRabbit requires reviews to be triggered manually" ([plans](https://docs.coderabbit.ai/management/plans), 2026-12-08). This repo has 7 stars. Turning `auto_review.enabled` to `true` would not start a review today. A review command from a person's account does start one, and a command from `github-actions[bot]` does not (evidence below).

If the owner wants a second reviewer that reads `AGENTS.md`, add the Claude Code GitHub Action later with `CLAUDE_CODE_OAUTH_TOKEN` from the owner's Claude subscription. It costs subscription usage, not CodeRabbit limits. Section "Second reviewer" has the workflow.

## What this repo does today

- `.coderabbit.yaml` sets `reviews.auto_review.enabled: false` and `labels: ["ai-review"]`. CodeRabbit reviews a PR only when it has that label.
- The last 60 merged PRs (#285 to #434) have no `ai-review` label. On each, `coderabbitai[bot]` posts "Review skipped. Auto reviews are limited based on label configuration." None of the 60 has a GitHub review or an inline CodeRabbit comment.
- The label worked when the owner used it. 13 PRs have it, the last one #188 on 2026-09-29. Inline comments: #188 has 6 (15 files), #133 has 27 (70 files), #151 has 0 (13 files), #138 has 0 (58 files), #160 has 0 (135 files).
- The CodeRabbit run summary on #434 (2026-12-08) shows "Plan: Advanced" and "Review profile: CHILL". The summary on #96 (2026-08-30) shows "Plan: Pro Plus". The docs give Advanced only to paid or trial organizations, so the label may be a display of the OSS tier. Run `@coderabbitai rate limit` on an open PR to see the real limit.
- Repo facts from `gh repo view` and `gh pr list`: public, owner `mimukit`, 7 stars, 0 forks, 0 cross-repository PRs in the last 200.

## How agent PRs are identifiable

- Author: every one of the 60 merged PRs has the author `mimukit`. The agents run `gh` with the owner's token, so the author does not separate agent PRs from human PRs.
- Branch: agent PRs use `issue-<n>-<slug>` (from issuekit and afkkit) or `hotfix-<slug>`. A few manual PRs use other names (`docs-restamp-stale-pages`, `fix-node-floor-24-15`).
- Labels: `via-agent` exists, but only for issues. `.github/workflows/label-agent-reports.yml` adds it to an issue whose body starts with `<!-- via-agent -->`. No PR carries it. PR labels in use are `docs: none` and, before #286, `human-review`.
- Body: afkkit PRs carry the sections "Open problems" and "Decisions taken for you" (#432). Other agent PRs have no fixed marker.

The branch prefix is the only reliable signal. Almost every PR in this repo is an agent PR, so the simplest rule is "review every same-repo PR" and let a label opt a PR out.

## CodeRabbit open-source plan, as of 2026-12-08

Source: [Plans and pricing](https://docs.coderabbit.ai/management/plans), fetched 2026-12-08.

| Limit (per developer, per hour) | OSS | Free (private) | Essentials |
|---|---|---|---|
| PR reviews | 1 to 10, scaled by stars and community | 1, summary only | 5 |
| IDE reviews | 1 | 3 | 5 |
| CLI reviews | 3 | 3 | 5 |
| Files per review | 100 to 300, scaled by community | 150 | 150 |
| Chat messages | 25 | none | 50 |

- Features: "Open-source projects get the former Team plan's features on unlimited public repositories." No credit card. Secure (security review with merge blocking, Blast Radius) is Advanced and Enterprise only. Public Essentials repositories may use up to 10 custom recipes and 10 custom pre-merge checks.
- Star gate: under 10 stars, every review needs a manual trigger: the "Trigger review" box in the status comment, `@coderabbitai review`, or `@coderabbitai full review`. A third-party report from 2026-12-04 quotes the skip notice "This repository does not receive automatic reviews because it has fewer than 10 stars" ([forge-kit #621](https://github.com/agigante80/forge-kit/issues/621)). The [OSS page](https://www.coderabbit.ai/oss) and the FAQ do not mention the gate.
- Counting: each incremental review after a push counts as a review. Automatic re-reviews pause after 5 reviewed commits by default ([pricing](https://www.coderabbit.ai/pricing)). A refused, rate-limited request costs nothing ([community cheat sheet, 2026-07-26](https://gist.github.com/Tatendaz/3c1adbc2b88c353142b675a1ef6fdac2)).
- OSS PR review limits are also scoped per repository. WordPress reported about one review per hour for the whole organization after its trial ended ([WordPress/contributor-toolkit #455](https://github.com/WordPress/contributor-toolkit/pull/455)).
- Pay per review removes the hourly limit: Essentials costs 1 Carrot ($1) per review, with 25 files per review ([pricing](https://www.coderabbit.ai/pricing)).

All config keys below work on the OSS plan. The [configuration reference](https://docs.coderabbit.ai/reference/configuration) marks none of them as plan-restricted.

| Key | Default | Use here |
|---|---|---|
| `reviews.auto_review.enabled` | `true` | No effect under 10 stars, because of the star gate |
| `reviews.auto_review.auto_incremental_review` | `true` | Set `false`, so a push does not use a review |
| `reviews.auto_review.auto_pause_after_reviewed_commits` | `5` | `0` disables the pause |
| `reviews.auto_review.labels` | none | `!` prefix is a negative match; with `enabled: false`, a positive label opts a PR in |
| `reviews.auto_review.base_branches` | none | Regex, unanchored; the default branch is always reviewed |
| `reviews.auto_review.ignore_title_keywords` | none | Case-insensitive title match skips the PR |
| `reviews.auto_review.ignore_usernames` | none | Exact match; useless here because every PR is `mimukit` |
| `reviews.auto_review.drafts` | `false` | Keep `false` |
| `reviews.auto_review.description_keyword` | none | A body keyword starts a review when auto review is off; not verified under the star gate |
| `reviews.profile` | `chill` | `quiet`, `chill`, or `assertive` |
| `reviews.path_filters` | none | `!glob` excludes; also controls the sparse checkout |
| `reviews.path_instructions` | none | Up to 20000 characters per entry |

## Workarounds inside the limits

1. Post the review command from a person's account. CodeRabbit ignores `@coderabbitai review` from `github-actions[bot]` and from a GitHub App token. Five repos report the same result, and a maintainer's fine-grained token works ([samanyudas/miri #49](https://github.com/samanyudas/miri/pull/49), [TimSchoenle/actions #1973](https://github.com/TimSchoenle/actions/pull/1973), [redhat-et/ProtoBot #91](https://github.com/redhat-et/ProtoBot/pull/91), [lmarkmann/dataseek #47](https://github.com/lmarkmann/dataseek/pull/47), [ryanduguid/github-agent-skills #15](https://github.com/ryanduguid/github-agent-skills/pull/15)). This is the only way past the star gate.
2. One review per PR. Use `full review` once when the PR opens, and set `auto_incremental_review: false`. The agent or the owner asks for `@coderabbitai review` after a fix push, when a second pass is useful.
3. Shrink the diff. `docs/wiki/generated/**` is written by `pnpm docs:generate` and CI checks it with `pnpm docs:check`, so a review of it adds nothing. In #397, 66 of 93 files are under `docs/wiki`. In #418, 25 of 166 files are under `docs/wiki`. The existing filters already drop `docs/qa`, `docs/plans`, `.agents`, `.claude` and `pnpm-lock.yaml`.
4. Opt out with a label. Keep `ai-review` as the manual trigger and use a `skip-ai-review` label checked by the workflow, for a PR that needs no review (a docs restamp, a version bump).
5. Wait out the rate limit. When CodeRabbit answers "Review limit reached", the workflow does not retry. The agent or the owner posts the command again later. A refused request does not use a review.
6. Split very large PRs. The cap is 100 to 300 files per review on OSS. #375 changed 521 files and #418 changed 166, so CodeRabbit reviews only part of such a PR.
7. Get 10 stars. The gate lifts and `auto_review.enabled: true` with `labels: ["!skip-ai-review"]` then works with no workflow. The hourly limit still scales with stars.

Not useful here: `base_branches` (all PRs target `main`), `ignore_usernames` (one author), and `drafts` (agents open ready PRs).

## Alternatives and complements

| Tool | Cost for this repo | Limits | Needs | Fit |
|---|---|---|---|---|
| CodeRabbit OSS | $0 | 1 to 10 PR reviews per hour; 100 to 300 files; manual trigger under 10 stars | App (installed) | Main reviewer, with the trigger workflow |
| Claude Code Action v1.0.296 (2026-12-05) | Claude subscription usage with `CLAUDE_CODE_OAUTH_TOKEN`, or API tokens with `ANTHROPIC_API_KEY` | Your own plan limits; Actions minutes are free on public repos | Secret; Claude GitHub App optional | Second reviewer that reads `AGENTS.md` and the code |
| GitHub Copilot code review | About $1.50 per review at the default Balanced level, from Copilot AI credits | Not in Copilot Free | Paid Copilot plan of the PR author or a ruleset | Good if the owner already pays for Copilot |
| OpenAI Codex review | Included in a paid ChatGPT plan, then credits | Code review usage is a separate pool; plan coverage differs by source | ChatGPT plan, Codex connected to GitHub | Posts only P0 and P1 findings; reads `## Code Review Rules` in `AGENTS.md` |
| Gemini Code Assist on GitHub | Enterprise only | 100+ reviews per day per install | Google Cloud project | Not an option: the consumer app shut down on 2026-07-17 |
| PR-Agent (open source) | Model API tokens only | Your own API limits | Secret and a workflow | Works, but the repo then owns the prompts and upgrades |
| Greptile | Free for approved non-commercial OSI projects; else $1 per credit, 50 free credits a month | Application required | App | Possible; approval is not certain |
| Sourcery | Free on public repos | Not published | App | Weaker on TypeScript monorepos in third-party reviews; not tested |

Sources: [Claude Code Action](https://github.com/anthropics/claude-code-action) and its `docs/solutions.md`, `docs/setup.md`, `docs/security.md` (read 2026-12-08); [Copilot code review](https://docs.github.com/en/copilot/concepts/agents/code-review); [Codex on GitHub](https://learn.chatgpt.com/docs/third-party/github); [Gemini consumer sunset](https://developers.google.com/gemini-code-assist/docs/deprecations/consumer-code-review); [PR-Agent](https://github.com/The-PR-Agent/pr-agent) (MIT, last push 2026-12-07); Greptile and Sourcery prices come from third-party pages dated 2026-11 ([repowise](https://repowise.dev/blog/comparisons/greptile-pricing), [aicodereview.io](https://aicodereview.io/tools/sourcery)) and need a check on the vendor page before use. The Codex plan list also comes from third-party pages that disagree ([cubic](https://www.cubic.dev/blog/codex-code-review), [repowise](https://repowise.dev/blog/comparisons/codex-code-review-setup-pricing)).

## Secrets and fork PRs

- A workflow on `pull_request` gets no repository secrets for a PR from a fork, and its `GITHUB_TOKEN` is read-only. A trigger or review job then does nothing on a fork PR. That is the safe default.
- `pull_request_target` runs with the base repo's secrets. Never check out the PR head under it and run a reviewer with a secret, because the PR code and a prompt injection in the diff can then read the secret. The Claude Code Action skips fork PRs unless `allow_fork_prs: "true"`, and by default refuses bots and users without write access ([security.md](https://github.com/anthropics/claude-code-action/blob/main/docs/security.md)).
- The trigger workflow below never checks out code. Its token can only write PR comments. The `if:` also skips fork PRs, so a fork contributor needs a maintainer to comment by hand.
- Use a fine-grained token scoped to `mimukit/saasaloy` only, with "Pull requests: read and write". Set an expiry and note the renewal date. A PAT is a static secret, so keep it out of any job that runs a model.

## Proposed change

`.coderabbit.yaml`:

```diff
 reviews:
-  # No review runs on its own. `enabled: false` plus a positive label match means
-  # CodeRabbit reviews a PR only after someone adds the `ai-review` label.
+  # Under 10 stars CodeRabbit reviews only on a command from a person. The
+  # `coderabbit-trigger` workflow posts one per new PR; the label stays a manual trigger.
   auto_review:
     enabled: false
+    auto_incremental_review: false
     labels:
       - "ai-review"
   path_filters:
+    # Written by `pnpm docs:generate` and checked by `pnpm docs:check` in CI.
+    - "!docs/wiki/generated/**"
     # Manual QA reports are committed back to the PR after the run, as a record of
```

New `.github/workflows/coderabbit-trigger.yml`:

```yaml
# CodeRabbit ignores review commands from github-actions[bot], and this repo is
# under the 10-star line, so the command is posted with the owner's token.
name: coderabbit-trigger

on:
  pull_request:
    types: [opened, ready_for_review]

permissions: {}

jobs:
  trigger:
    if: >-
      github.event.pull_request.head.repo.full_name == github.repository &&
      !github.event.pull_request.draft &&
      !contains(github.event.pull_request.labels.*.name, 'skip-ai-review')
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - run: gh pr comment "$NUMBER" --repo "$REPO" --body '@coderabbitai full review'
        env:
          GH_TOKEN: ${{ secrets.CODERABBIT_TRIGGER_TOKEN }}
          NUMBER: ${{ github.event.pull_request.number }}
          REPO: ${{ github.repository }}
```

Setup steps for the owner:

1. Create a fine-grained token for `mimukit/saasaloy` only, with "Pull requests: read and write".
2. Save it as the repository secret `CODERABBIT_TRIGGER_TOKEN`.
3. Create the label `skip-ai-review`.
4. Merge the two files, then open a test PR and look for "Review triggered" from `coderabbitai[bot]`.

To limit the trigger to agent branches, add `startsWith(github.head_ref, 'issue-') || startsWith(github.head_ref, 'hotfix-')` to the `if:`. Not recommended, because almost every PR here is an agent PR.

A zero-secret variant: the agent posts `@coderabbitai full review` with `gh pr comment` right after `gh pr create`, because the agents already act as `mimukit`. That needs a line in `AGENTS.md` or in the PR skills, and a human-opened PR gets no review. The workflow covers both cases.

Cost: $0. At 1 PR review per hour, a day with more than one PR per hour waits; a refused request costs nothing and the owner reposts the command.

## Second reviewer (optional)

Add this when CodeRabbit misses repo rules that `AGENTS.md` states (for example `<CAP>_PROVIDER` with no fallback, plural table names). It runs once per PR open and reads the whole checkout.

```yaml
name: claude-review
on:
  pull_request:
    types: [opened, ready_for_review]
jobs:
  review:
    if: github.event.pull_request.head.repo.full_name == github.repository
    runs-on: ubuntu-latest
    timeout-minutes: 30
    permissions:
      contents: read
      pull-requests: write
      id-token: write
    steps:
      - uses: actions/checkout@v6
        with:
          fetch-depth: 1
      - uses: anthropics/claude-code-action@v1
        with:
          claude_code_oauth_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
          prompt: |
            REPO: ${{ github.repository }}
            PR NUMBER: ${{ github.event.pull_request.number }}
            Review this PR against AGENTS.md. Report only bugs and broken AGENTS.md rules.
            Use mcp__github_inline_comment__create_inline_comment for each finding.
          claude_args: |
            --allowedTools "mcp__github_inline_comment__create_inline_comment,Bash(gh pr comment:*),Bash(gh pr diff:*),Bash(gh pr view:*)"
```

`CLAUDE_CODE_OAUTH_TOKEN` comes from `claude setup-token` on a Pro or Max account ([setup.md](https://github.com/anthropics/claude-code-action/blob/main/docs/setup.md)). The runs use the same plan limits as the owner's interactive work. An API key instead bills per token. A 7000-line PR such as #432 can take several dollars of tokens per review; measure the first few runs before deciding.

## Open questions

- Does a label trigger (`ai-review`) still start a review under the star gate? The label reviews in September ran when the repo had fewer than 10 stars, and the gate notice is from December. Add the label to one PR to find out.
- What is the real OSS hourly limit for this repo? `@coderabbitai rate limit` answers without using a review.
- Why does the run summary say "Plan: Advanced"? If the organization is on a trial, the limits change when it ends. The CodeRabbit dashboard under Subscription shows the plan.
