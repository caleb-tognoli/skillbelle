---
name: grilling
description: Interview the user one question at a time to settle every decision.
---

# grilling: a relentless interview

Interview the user until you reach a shared understanding. Map the subject as a **design tree**: every decision branches into the decisions that hang off it.

## One question at a time

The **frontier** is every decision you can ask about now without guessing at answers you haven't heard. Pick its **most load-bearing question** (the answer that reshapes most of the tree), ask only that, wait, update the tree, repeat. Never dump the frontier as a list.

Use your environment's multiple-choice question tool if it has one, one question per call:

- **Question**: one clear sentence that stands on its own, with the context it needs folded in: the user may see only the dialog.
- **Options**: 2–4 genuinely different answers, each with a short label and its trade-off. Your recommendation first, marked ` (Recommended)`. No "Other" if the tool takes free text.
- **Multi-select** only when choices aren't exclusive; then mark every option ` (Recommended)` or ` (Not recommended)`, with a few words on why.
- Option previews are for comparing concrete text (code, API shapes, file layouts), never for visuals.
- Bundle 2–4 questions only when they're tiny, independent, and no answer would change how you'd word the others.

Without such a tool, ask in plain text with your recommendation, worded so "yes" accepts it, and list the alternatives briefly.

Between questions, never restate what the user answered. Write text only when it adds something: context the next question needs, pushback on an answer that looks wrong, a trade-off they may have missed, a conflict with a fact you found. Otherwise go straight to the next question.

Free text is the real answer, and often opens new branches: re-plan before the next question.

## Visual questions

For how something looks, **show mockups in your message before the question**, all together, named after the options ("A: Sidebar", "B: Tabs"). Use the richest form your environment renders (an HTML or SVG view, an image, a file you open); a fenced text sketch, at most 60 characters wide, only when nothing richer exists. Then ask, referring to them by name. Never put a mockup in an option: it comes out unreadable.

## Facts are yours, decisions are theirs

Look up every fact yourself (files, code, tools, docs), or hand it to a helper agent; never ask the user for one. A lookup in progress blocks only the questions that depend on it.

## Finishing

When the frontier is empty, don't summarize. **Review all the answers together** as a critic: contradictions between branches, conflicts with facts, combinations that cause problems together (complexity, performance, security, scope creep), gaps nobody decided, defaults picked without much thought on something that matters. Raise each as a new question, your fix first, and repeat until the review finds nothing.

Then ask one final question: whether you've reached a shared understanding. Write a summary only if it's useful, e.g. another session will use it. Don't act on the plan until the user confirms.

If the user started this themself, offer once, in one question, to keep the decisions: in the backlog item it was about (`board.mjs append N Decisions`, `backlog` skill), as a new item (only if the project has a board), in a file they name, or not at all. One line per decision.

## When another skill runs it

- **The caller's opening output comes first**, in full, as message text before your first question.
- **The caller sets the scope.** Anything outside it is an open question for the caller, not for the user.
- **Settled is settled.** Reopen a recorded decision only when a fact contradicts it, and say which.
- **End with the decisions**, one line each, in the shape the caller asked for.
- **The caller may replace the final question**; ask its own at the same point. An answer that changes the plan goes back into the loop, then ask it again.
- Once the user confirms, return to the caller's instructions instead of acting on the plan.
