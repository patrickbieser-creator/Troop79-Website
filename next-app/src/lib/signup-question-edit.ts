/**
 * Which edits to a signup question are safe (Plans/Completed/Posts.md decision 20: questions could only be removed, never
 * edited). Rewording, retargeting (who is asked), required, and adding options are always fine. Once anyone has
 * answered, an edit that would orphan an answer is refused with the reason: changing the kind of answer, moving the
 * question between families and leaders, or dropping an option someone chose. Pure, so the action and its tests share it.
 */
export interface QuestionShape {
  prompt: string;
  input_type: 'text' | 'number' | 'choice';
  choices: string[];
  leader_only: boolean;
}

export function questionEditProblem(before: QuestionShape, after: QuestionShape, answers: readonly string[]): string | null {
  if (!after.prompt.trim()) return 'Give the question a prompt.';
  if (after.input_type === 'choice' && after.choices.length === 0) return 'A choice question needs at least one option.';
  if (answers.length === 0) return null;

  const n = answers.length;
  const already = `${n} ${n === 1 ? 'answer is' : 'answers are'} already in`;
  if (after.input_type !== before.input_type) {
    return `${already}, so the kind of answer can’t change. Add a new question instead.`;
  }
  if (after.leader_only !== before.leader_only) {
    return `${already}, so it can’t move between the family form and a leader-only column.`;
  }
  if (after.input_type === 'choice') {
    const kept = new Set(after.choices);
    for (const option of before.choices) {
      if (kept.has(option)) continue;
      const times = answers.filter((a) => a === option).length;
      if (times > 0) return `“${option}” was chosen ${times} ${times === 1 ? 'time' : 'times'}: keep that option.`;
    }
  }
  return null;
}

/** A choice list as stored: trimmed, blanks dropped, duplicates removed (first one kept). */
export function cleanChoices(choices: readonly string[]): string[] {
  return [...new Set(choices.map((c) => c.trim()).filter(Boolean))];
}
