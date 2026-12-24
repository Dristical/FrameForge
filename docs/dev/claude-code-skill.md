# The FrameForge Claude Code skill

FrameForge ships a [Claude Code](https://docs.claude.com/en/docs/claude-code) skill for people who
work on the code with Claude. It gives Claude the repo's rules, a map of where things live, recipes
for common changes and a list of traps already hit, so it doesn't have to work them out each time.

It lives in the repo at `.claude/skills/frameforge-development/`:

| File | What it holds |
|---|---|
| `SKILL.md` | The four rules every change follows, the build order for a feature, how to debug by layer, the definition of done with exact commands, and how to work with the maintainer. |
| `references/code-map.md` | Every source file and what it does, by module. |
| `references/recipes.md` | Step-by-step patterns: a new command, a rendered clip property, a schema migration, an IPC channel, a pack item type, a prepared media variant, a shortcut, an E2E spec, a dependency. |
| `references/pitfalls.md` | Problems that cost real time in this repo, with the fix for each. |

Claude reads `SKILL.md` when a task matches the skill's description. It opens the reference files
only when it needs them.

## Install

**Working in this repository:** nothing to install. Claude Code loads project skills from
`.claude/skills/` when you start a session in the repo folder. To check, start a new session
and type `/`: `frameforge-development` appears in the list. You can also call it directly with
`/frameforge-development`. A session that was already open when the skill was added won't see it
until you restart.

**On another machine or a fork:** clone the repo and open Claude Code in it. The skill comes with
the code, so it always matches the version you have checked out.

**As a personal skill** (rarely useful, since the skill describes this repo): copy the folder to
`%USERPROFILE%\.claude\skills\frameforge-development\`. A project copy and a personal copy with the
same name can confuse which one loads, so keep only one.

## Keeping it useful

- When a problem costs more than a few minutes, add it to `references/pitfalls.md`: symptom,
  cause, fix.
- When you add a module or move a responsibility, update `references/code-map.md` in the same
  change.
- Keep `SKILL.md` short (under ~200 lines). Put detail in a reference file and point to it.
- Explain the reason behind a rule, not only the rule. Claude follows a reason better than a bare
  "always".
- `CLAUDE.md` stays the short contract. The skill is the working knowledge behind it.

## How it was tested

The skill was used on two real tasks in this repo before it was called done (December 2026):

1. **Debugging a timeline drag test that fails only in the full suite.** The skill's E2E advice
   (rerun the spec alone, read the error context, don't guess) led to a fix in the test's drag
   helper: wait until the target is stable and actually hit before pressing. That fix is now in
   `pitfalls.md`.
2. **End-to-end coverage for PNG stickers, sounds and fonts from asset packs.** This followed
   recipe 5 (pack item types) and recipe 8 (E2E spec). The test builds a pack at test time from a
   generated PNG, a generated tone and an OFL font, then checks each one in the preview, the
   project and the font list. Writing it turned up one more pitfall: an earlier test that leaves a
   dialog open blocks the next one.
