# GPU Setup Checker: design rules

This file is the source of truth for the interface. If the code and this file disagree, fix one of them in the same change.

**The job of the UI:** show a developer, in a few seconds, which machines a setup guide works on, where it breaks, and proof that the fix works.

## 1. What we learned from the reference products

Confidence: **A** = read from the product's own page or published package. **B** = our own knowledge or third-party write-ups, so we take the idea and not the numbers.

| Product | What it does well | What we take | What we leave | Confidence |
|---|---|---|---|---|
| Vercel | Near-black page, grey text, 14px interface text, 1px borders. Status is a small mark with a word beside it, and only the active state moves | Neutral palette, white primary button, Geist Sans and Geist Mono, one moving mark for "running", its [interface guidelines](https://vercel.com/design/guidelines) | 64px marketing type, pure black, Title Case buttons | A |
| Linear | Its [redesign](https://linear.app/now/how-we-redesigned-the-linear-ui) set out to cut visual noise, align everything, and raise hierarchy and density. It limited accent colour to look neutral, and made dark-mode text lighter for contrast | Dense aligned rows, few surfaces, neutral greys, light text | Sidebar and tabs (we have three screens) | A for the reasons, B for the look (its stylesheets were blocked) |
| GitHub Actions | Steps in run order, status beside each step, logs one click away | Step order, icon + duration, log opens on the failure | One page per job, which makes machines hard to compare | B for layout, A for colours (`@primer/primitives` 11.10.1) |
| GitHub pull request | Line tint, stronger tint on the line number, strongest on the changed words | The three-level diff tint, unified view, +/− signs as well as colour | File tree, review tools | A for diff colours, B for layout |

We copy no logo, name, illustration or page layout from these products.

## 2. Principles

1. **Compare first.** Machines sit side by side and steps line up across them. This grid, "the matrix", is our signature and appears on every screen.
2. **Colour means status.** Green, red, amber and blue are never decoration.
3. **Evidence before opinion.** Every failure links to the log line that proves it. Every fix shows the exact lines changed.
4. **Finished does not mean working.** A model that runs on the CPU of a GPU machine is a failure, and we say so in words.
5. **Never fake a result.** A recorded run is labelled "Recorded run" on every screen that shows it.

## 3. Colour

Dark theme only for now. Use the tokens, never raw hex, in components.

| Token | Value | Use |
|---|---|---|
| `canvas` | `#0e0f11` | Page |
| `surface` | `#15171a` | Matrix, cards, inputs |
| `raised` | `#1d2024` | Hover, selected cell |
| `inset` | `#090a0b` | Logs and diffs |
| `line` | `#272a2f` | Dividers and quiet borders |
| `line-strong` | `#686f78` | Borders of inputs and buttons |
| `ink` | `#eceef0` | Main text, primary button fill |
| `muted` | `#a0a6ad` | Secondary text |
| `faint` | `#858b93` | Line numbers, waiting steps |
| `pass` | `#4cc38a` | Passed |
| `fail` | `#ff6b70` | Failed |
| `run` | `#f0b429` | Running |
| `info` | `#6cb2ff` | Links, focus ring |

- Text contrast is at least 4.5:1 on every surface it is used on. Input and button borders are at least 3:1. `npm test` checks this.
- Tints are the status colour at 12% (line), 24% (line number) and 38% (changed words).
- Status is always **icon + word or label + colour**. It must still read in greyscale.

## 4. Type

Geist Sans for the interface. Geist Mono for anything a developer could paste: commands, versions, paths, logs, durations.

| Role | Size / line | Weight |
|---|---|---|
| Page heading | 32 / 38 (26 / 32 on phones) | 600 |
| Screen title | 20 / 28 | 600 |
| Section title | 15 / 22 | 600 |
| Body and controls | 14 / 21 | 400 or 500 |
| Label, caption | 13 / 18 | 400 or 500 |
| Logs, diffs | 13 / 20 mono | 400 |

- Nothing below 12px. Inputs are 16px on phones so iOS does not zoom.
- Durations use tabular numbers so they do not jump.
- Sentence case everywhere. No all-caps labels.

## 5. Space, shape, depth

- 4px grid: 4, 8, 12, 16, 24, 32, 48, 72.
- Content width 1120px. Side padding 24px, 16px on phones.
- Radius: 6px controls, 10px containers, full only for dots.
- Depth comes from surface steps and one border. No shadows, glows, gradients or glass.
- Do not put a card inside a card. Use a divider.

## 6. Motion

- 120ms for hover and press, 200ms for things that appear. Ease-out.
- The one memorable moment is the matrix turning from red to green in the second attempt. Nothing else competes with it.
- Playback that runs by itself can always be paused or skipped.
- With `prefers-reduced-motion`, spinners stop and transitions are off. Results still update.

## 7. Components

**Matrix.** Rows are steps, columns are machines. A real `<table>` with row and column headers. Each finished or running cell is a button that opens its log. States: waiting, running, passed, failed, not tested, skipped. "Not tested" is blue: our machine could not run the step, so it never counts against the guide. On phones the cells show icons only, and the full status stays in the accessible name.

**Run playback.** Pause and skip while it runs, replay when it ends. The picked attempt and cell are kept in the URL, so a refresh or a shared link opens the same log.

**Log viewer.** Inset surface, line numbers, error lines tinted and marked. It opens the first failure by itself, until the user picks a cell; after that it never moves the selection. It follows new lines only while the user is at the bottom.

**Diff.** Unified, with +/− signs, old and new line numbers, and changed words marked.

**Buttons.** One primary (white) button per screen. Others are bordered or plain text. Labels are verbs that name the result: "Test setup", "Copy patch". 36px high, 44px on touch screens.

**Link field.** Validates when submitted, not while typing. The error says what to paste. Accepts `github.com/owner/repo` with or without `https://`.

**Attempt switch.** "Original guide" and "Fixed guide". Shows the pass count for each.

## 8. Words

- Plain English, short sentences, second person.
- Name the cause, then the effect: "The guide installs CPU-only PyTorch, so the model never used the GPU."
- Use one word for one thing: **guide** (not docs or README), **machine** (not environment or runner), **step**, **attempt**.
- Work in progress ends with an ellipsis: "Fixing it…". Placeholders show an example and end the same way.
- Errors say what happened and what to do next. No apologies, no exclamation marks.

## 9. Accessibility

- Everything works by keyboard, with a visible 2px `info` focus ring.
- Run progress is announced politely in one short sentence, not line by line.
- A "Skip to content" link comes first on every page.
- Commands, paths and project names are marked `translate="no"`, so a translated page never breaks them.
- Scrollable logs can take keyboard focus.
- Layout works from 360px wide and at 200% zoom, with no sideways page scroll.

## 10. Check before merging

- [ ] Only status uses colour
- [ ] One primary button on the screen
- [ ] Works with keyboard only
- [ ] Refresh and Back keep the view
- [ ] Checked at 390px and 1280px
- [ ] Empty, running, failed and passed states all look right
- [ ] Long repo names and long log lines do not break the layout
- [ ] Recorded runs are labelled
