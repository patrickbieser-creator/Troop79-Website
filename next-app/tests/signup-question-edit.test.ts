import { describe, it, expect } from 'vitest';
import { cleanChoices, questionEditProblem, type QuestionShape } from '../src/lib/signup-question-edit';

/**
 * Editing a signup question (Posts decision 20's standards fix: questions could only be removed). A question that
 * already has answers can still be reworded, retargeted or made optional; what would orphan an answer is refused.
 */
const shoe: QuestionShape = { prompt: 'Shoe size', input_type: 'choice', choices: ['S', 'M', 'L'], leader_only: false };

describe('questionEditProblem', () => {
  it('Leader_CanRewordAnAnsweredQuestion', () => {
    expect(questionEditProblem(shoe, { ...shoe, prompt: 'Boot size' }, ['M'])).toBeNull();
  });

  it('Leader_CannotSaveABlankPrompt', () => {
    expect(questionEditProblem(shoe, { ...shoe, prompt: '  ' }, [])).toMatch(/prompt/);
  });

  it('Leader_CannotSaveAChoiceQuestion_WithNoOptions', () => {
    expect(questionEditProblem(shoe, { ...shoe, choices: [] }, [])).toMatch(/at least one option/);
  });

  it('Leader_CannotChangeTheKindOfAnswer_WhenAnswersExist', () => {
    expect(questionEditProblem(shoe, { ...shoe, input_type: 'text', choices: [] }, ['M'])).toMatch(/kind of answer/);
  });

  it('Leader_CanChangeTheKindOfAnswer_WhenNobodyAnswered', () => {
    expect(questionEditProblem(shoe, { ...shoe, input_type: 'text', choices: [] }, [])).toBeNull();
  });

  it('Leader_CannotDropAnOptionSomeoneChose', () => {
    expect(questionEditProblem(shoe, { ...shoe, choices: ['S', 'L'] }, ['M', 'M'])).toMatch(/“M” was chosen 2 times/);
  });

  it('Leader_CanDropAnOptionNobodyChose_AndAddOthers', () => {
    expect(questionEditProblem(shoe, { ...shoe, choices: ['M', 'L', 'XL'] }, ['M'])).toBeNull();
  });

  it('Leader_CannotMoveAnAnsweredQuestion_BetweenFamiliesAndLeaders', () => {
    expect(questionEditProblem(shoe, { ...shoe, leader_only: true }, ['S'])).toMatch(/leader-only/);
  });
});

describe('cleanChoices', () => {
  it('Choices_AreTrimmedDedupedAndBlankless', () => {
    expect(cleanChoices([' S', 'M', '', 'M ', 'L'])).toEqual(['S', 'M', 'L']);
  });
});
