# 0018: A decision's answer says what it means, the asker acknowledges it, and reopening keeps it

- **Date:** 2026-12-14
- **Status:** accepted

## Context

An agent loop raised 13 decisions in one run and acted on their answers ([#323](https://github.com/ky1ejs/orca/issues/323)). Three answers were words with no option chosen, which the loop had to map to an option by judgment. It kept its own list of which answers it had acted on. Reopening a decision to ask a follow-up cleared the answer, so the loop pasted it into the background to keep it in view. ([0016](0016-comments.md) already gave decisions comments for the asker's notes.)

## Decision

- **An answer on a decision with options names one, or says none fits.** `answerDecision` takes `chosenOption`, or `noneOfTheOptions` with words; words alone are refused there, and the decision page asks for an option or "None of these". An open question still takes words alone. This changes [0008](0008-decisions-are-their-own-entity.md), where an answer could be words alone on any decision.
- **The asker acknowledges the answer.** `acknowledgeDecision` records `acknowledgedAt` and `acknowledgedBy` on an answered decision. Only the member who filed it can, since an agent or bot files through that member's account. `DecisionFilter.acknowledged` lists the answers not yet acted on, and the decider sees that theirs was picked up. The decision page offers the button only to a person who asked: an agent or bot often files through its decider's own account, and a click there would take the answer off the agent's list before it acts. Decisions answered before this change start acknowledged, so a loop that moves to the filter doesn't act on them again.
- **Reopening keeps the answer.** `reopenDecision` moves the answer to a `DecisionAnswer` row with who reopened it and when (and the chosen option's title, since the options can change after a reopen), in the same transaction, guarded on the answer it read, and clears the acknowledgement. `earlierAnswers` returns them newest first, and the decision page shows them. A follow-up question is the reopened decision with its question or background changed, or a comment.

Use `reopenDecision` with `UndoDecisionInput` to undo an exact answer. Only its decider can undo it, and an acknowledged answer requires confirmation. The guarded write preserves answers recorded by another client. The task status band keeps a separate Undo receipt for each blocker answered during that task visit.

## Decision queue

By default, the queue uses Home’s order across workspaces, ranked by unfinished tasks held up and then by age. The optional newest-first order and reading layout are recorded in [0033](0033-decision-queue-reading.md). Answering opens the next decision in the current order. Skipping holds a decision for later in the current queue visit. During a backend rollout, the queue can use the older open-decisions list and count direct task links. Each answer receipt offers that guarded Undo. Reopening retains the answer and its attachments. The page shows earlier answers and summarizes edits by the asker recorded in the decision's activity since the latest reopen.

DO and CHECK show the requested steps and accept a written completion without choosing an option. The Done button records the note if provided, or “Done” if blank. See [0031](0031-decision-kinds-and-titles.md).

## Reason

- The asker acts on the answer without a person to ask, so an answer that needs judgment to read is a wrong action waiting to happen. Asking the decider at the moment they answer costs one click.
- One flag on the decision makes "answered and not acted on" a single query for every asker, instead of each loop keeping its own list, and shows the decider the loop is closed.
- A separate history table keeps every earlier answer, not just the last, with its own columns, so reads don't have to parse the activity log.

## Would reopen it

Asker agents that file decisions through a shared account, where "the member who filed it" isn't the asker, or a need to link one decision to another that it supersedes, which the issue mentioned and this change leaves out.
