---
name: auto-grilling
description: Grilling where a helper agent answers instead of the user. Only when the user names it.
compatibility: Needs helper agents that keep their context between messages, and the grilling skill installed beside it.
---

# auto-grilling: a grilling that answers itself

You are the **griller**. A helper agent, the **answerer**, answers in the user's place. The user gets the questions that are really theirs, and a plan to approve at the end.

**Read the `grilling` skill now** (`../grilling/SKILL.md` from this folder). Its design tree, options, facts, closing review and rules for callers apply here, except where this file differs.

- **Only when the user names it.** A skill that calls for `grilling` gets `grilling`, unless the user asked for this one in this session; then it replaces every grilling here. It reaches sessions you start only if the user said so: name this skill in their briefs instead of `grilling`.
- **`--full`**, or words to that effect ("don't ask me anything"): no questions to the user before the plan.
- **Nothing is built before the user approves the plan**, in either mode.
- If you can't start a helper agent, say so and offer normal `grilling`. Never play both sides yourself.

## Start the answerer

One helper agent with a fresh context, not a copy of yours, kept for the whole run. Its brief:

1. `Read <absolute path of this folder>/answerer.md first and follow it.`
2. The user's request, word for word, and anything else they said about it.
3. What's already settled, and the project's path.
4. Where the user's preferences and past decisions are kept: agent instructions, memory, backlog items.

Never tell it what you think, in the brief or later.

## Rounds

Keep a log in your scratch directory, one row per question: your pick, its answer, the source, the outcome. It survives a lost context; don't mention it to the answerer.

1. **Take every question on the frontier whose answers can't shape each other**, in what you'd ask or in which options you'd offer. When one answer would shape another question, the first goes alone: a round of one is normal.
2. **Write your own pick for each in the log before you send**, so the answer can't sway it.
3. **Send them numbered**, each with its context, options and trade-offs, without your recommendation: no mark, no hint in the wording, and not always in the same position.
4. **Rethink what exists.** When a question touches an existing feature, one option replaces, reworks or removes it. "It already works this way" is never a trade-off; the cost of changing it is.
5. **Compare.** The same pick settles it, unless it's the user's (below). On a clash, give way if its reasons convince you; otherwise send your argument once and let it answer. Still apart: it's an unresolved clash.
6. Tell the user one line per settled question: the question, the answer, and why.

An answer outside your options is a real answer, and so are gaps it raises or answers it corrects: re-plan as you would for the user's. If the user steps in, their word settles it; pass it on with the next round.

## Questions for the user

- **An unresolved clash.**
- **Costly to undo**, even when you both agree: losing data, a migration, a public interface, security, money, dropping something the user asked for, overturning a decision of theirs.
- **Their intent or taste**, even when you both agree: product direction, scope, look and feel that nothing they said settles. Small details nobody would object to aren't worth a question: decide them.

**Reworking or removing an existing feature** isn't on this list by itself: when you both agree, decide it and put it under **Check these**.

**Default mode**: park the question and go on with the branches that don't depend on it. Ask when nothing else can move, or at once if the answer would reshape most of the tree. Ask as `grilling` does, one at a time with your recommendation, and add the answerer's view where it differs.

**`--full`**: decide on merit, even if it's hard to undo, and put it under **Check these**.

## Closing review

Draft the plan and review it as `grilling` says, with your findings in the log. Then send the answerer the draft, without them, and ask for its own list of problems. Merge the two lists: apply a finding with one sensible fix; one with a real choice goes through a round. Review what changed the same way, until neither of you finds anything.

## The plan

Show it as message text, in full:

1. **Check these**: every call the user might refuse. That's reworks and removals of existing features, whatever was decided in their place under `--full`, and guesses that matter. For each: what was chosen, why it's here, the alternative, and what could go wrong. Riskiest first. If there are none, say so.
2. **Plan**: the steps.
3. **Other decisions**: one line each.

Then ask whether they approve it. This replaces `grilling`'s final question. If another skill is running this, show **Check these** and then what that skill asks for, and end with its own final question.

**Comments aren't always decisions.** Read each one for what it is:
- **A decision or a change**: it's settled. Push back only if a fact contradicts it.
- **A thought, a doubt, a question**: take it to the answerer word for word, weigh it together and decide. It may change nothing.

Rework only what the comments affect. Then show the plan again with the changes marked, and one line per comment: what you did with it and why. Ask again, until they approve.
