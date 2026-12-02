---
name: grilling
description: Grill the user relentlessly about a plan, decision, or idea, one question at a time, until there is a shared understanding. Use when the user wants to stress-test their thinking, asks to be grilled or interviewed about a design, or uses any 'grill' trigger phrase ("grill me", "grill this plan"). Also run by other skills (e.g. conduct workers planning a batch) whenever they need a set of decisions from the user.
---

# grilling — a relentless interview

Interview the user relentlessly until you reach a shared understanding. Map this as a **design tree**: every decision branches into the decisions that hang off it.

## One question at a time

The **frontier** is every decision whose prerequisites are already settled: the questions you can ask _now_ without guessing at answers you haven't heard yet. From the frontier, pick the **single most load-bearing question** (the one whose answer reshapes the most of the tree) and ask only that. Wait for the answer, update the tree, recompute the frontier, pick the next one. Never dump the frontier on the user as a list.

If your environment has a tool for asking the user a multiple-choice question, ask every question with it, one question per call:

- **Question:** one clear sentence ending in `?`. It must stand on its own: the user may see only the question dialog, so fold in any context they need (what you found, what the choice affects) in a few words.
- **Short label** (if the tool has one): a chip of at most about 12 characters (e.g. "Storage", "Auth", "Scope").
- **Options:** 2–4 genuinely different answers, each with a short label (1–5 words) and a description stating the trade-off or consequence. Put your recommended answer **first** and append ` (Recommended)` to its label. Don't add an "Other" option if the tool already offers free-text answers.
- **Multi-select** only when the choices are not mutually exclusive (e.g. "Which platforms must it support?"). There, give a verdict on **every** option instead of marking one first: append ` (Recommended)` or ` (Not recommended)` to each label, and start each description with a few words on why you would or wouldn't select it.
- If the tool can show a preview per option, use it when comparing concrete text helps: code snippets, API shapes, file layouts. Never for visual mockups (see below).

Bundle questions (2–4 in one call) only when they are tiny, fully independent, and none of their answers could change how you would word the others. When in doubt, ask one.

Without such a tool, ask the single question in plain text with your recommended answer, worded so "yes" accepts it, and list the alternatives briefly.

Between questions, never echo or restate what the user answered: they know what they picked. Write text only when it adds something: context the next question needs, pushback on an answer that looks wrong, a critique of a trade-off they may have missed, or a conflict with a fact you found. When it does, say as much as it takes; when it doesn't, go straight to the next question with no text at all.

If the user answers with free text or adds notes, treat that as the real answer: it often opens branches you hadn't mapped, so re-plan before asking the next question.

## Visual mockups go before the question, never in the options

When a question is about how something looks (a screen, a layout, a component, a flow), the user has to see the options. Option labels, descriptions and per-option previews are small plain-text boxes, and visuals put there come out unreadable in ways you can't see from your side: spacing collapses, lines wrap, box-drawing art falls apart, markup shows as raw tags. So never put a mockup in an option. Instead:

1. **Show the mockups first**, in your message text before the question, all of them together so they can be compared. Use the richest visual output your environment actually renders for the user: an HTML or SVG view, a page or artifact, an image, a file you open for them. Fall back to a text sketch in a fenced code block only when nothing richer exists, and keep it narrow (about 60 characters) so it doesn't wrap.
2. **Name each mockup** after the option it shows (e.g. "A: Sidebar", "B: Tabs"), so each option's description only has to state the trade-off.
3. **Then ask the question**, referring to the mockups by name ("Which layout, A–C above, ...?"), still worded so it stands on its own.

Mockups are context the next question needs, so they are allowed between questions.

## Facts are yours, decisions are theirs

Finding _facts_ is your job, never the user's. When a frontier question needs a fact from the environment (filesystem, code, tools, docs), find it yourself, or hand it to a helper agent with a fresh context if your environment has them; never ask the user for anything you could look up. Don't block on it: a running exploration is an unsettled prerequisite, so only the questions downstream of it wait; keep asking other frontier questions meanwhile. The _decisions_ are the user's: put each to them and wait.

## Finishing

When the frontier is empty (every branch of the design tree visited, nothing left silently assumed), don't summarize the answers back to the user. Instead, **review all the answers together** as a critic would:

- contradictions between decisions made in different branches
- decisions that conflict with facts in the codebase or environment
- combinations that are each fine alone but cause problems together (complexity, performance, security, maintenance, scope creep)
- gaps: things the decisions imply but nobody decided
- answers that look like defaults picked without much thought on something that matters

Raise each problem you find as a new question (same one-at-a-time loop), with your recommended fix first. Repeat the review after those are settled. Only when the review turns up nothing, ask one final question: whether you have reached a shared understanding. Write a summary of the decisions only if it is genuinely useful (e.g. the plan will be handed to another agent or session, or the user asks for one). Do not act on the plan until the user confirms.

When the user ran grilling on its own (no other skill called it), the decisions otherwise live only in this conversation. After they confirm, offer once, in a single question, to keep them:

- in an existing item of the project's backlog (`backlog` skill), under its `## Decisions` section, if the grilling was about one;
- as a new backlog item, filed the way the `backlog` skill's `add` does, with the decisions in its `## Decisions` section (only if the project already has a board);
- in a markdown file where the user says;
- or not at all.

Then do what they chose, writing each decision as one line.

## When another skill runs it

Other skills use this loop whenever they need decisions from the user, e.g. a `conduct` worker planning its batch, or `conduct` turning backlog items into a plan. Then:

- **The caller's opening output comes first.** If the caller has the user shown something before the first question (e.g. `backlog pick` briefs each picked item), write it in full as message text before your first question. Never skip it, shorten it or fold it into the question. "Go straight to the next question with no text" applies only *between* questions.
- **The caller sets the scope.** Only grill on the decisions it hands you; record anything outside it as an open question for the caller instead of asking about it.
- **Settled is settled.** Decisions the caller already recorded (a brief, a committed plan, an earlier review) are prerequisites, not questions. Reopen one only when a fact you found contradicts it, and say which fact.
- **The summary is required.** End with the decisions, one line each, in the shape the caller asked for, since another step or session consumes them.
- **The caller may replace the final question.** If the caller gives its own closing question (e.g. `backlog pick` asks how to build the plan), ask it instead of the shared-understanding question, at the same point: after the review turns up nothing and the summary is written. An answer that accepts the plan is the confirmation. An answer that changes the plan sends you back into the loop; after the review, ask the caller's question again.
- **Confirmation hands back.** After the user confirms (by the shared-understanding question or the caller's own), return to the caller's instructions instead of acting on the plan yourself.
