export const CONTENT_VERSION = 'home-0.1.0';

export type Task = {
  id: string;
  kind: 'recognition' | 'production' | 'spatial';
  prompt: string;
  answers: readonly string[];
  hint: string;
  explanation: string;
  options?: readonly { value: string; label: string }[];
};

export type Mission = {
  id: string;
  title: string;
  level: 'A1' | 'A2-extension';
  objectives: readonly string[];
  tasks: readonly Task[];
};

export const lexicon = [
  { id: 'tisch', article: 'der', lemma: 'Tisch', plural: 'die Tische', gloss: 'table' },
  { id: 'tasse', article: 'die', lemma: 'Tasse', plural: 'die Tassen', gloss: 'cup' },
  { id: 'regal', article: 'das', lemma: 'Regal', plural: 'die Regale', gloss: 'shelf' },
  { id: 'stuhl', article: 'der', lemma: 'Stuhl', plural: 'die Stühle', gloss: 'chair' },
  { id: 'lampe', article: 'die', lemma: 'Lampe', plural: 'die Lampen', gloss: 'lamp' },
  { id: 'buch', article: 'das', lemma: 'Buch', plural: 'die Bücher', gloss: 'book' },
] as const;

export const missions: readonly Mission[] = [
  {
    id: 'home-discovery', title: 'Find things at home', level: 'A1',
    objectives: ['Recognize household nouns', 'Recall a noun with its article'],
    tasks: [
      { id: 'find-table', kind: 'recognition', prompt: 'Select the table: der Tisch.',
        answers: ['tisch'], hint: 'Look for the object used for eating or working.',
        explanation: 'The table is der Tisch. The plural is die Tische.',
        options: [{ value: 'tisch', label: 'Table' }, { value: 'regal', label: 'Shelf' }, { value: 'stuhl', label: 'Chair' }] },
      { id: 'recall-cup', kind: 'production', prompt: 'Write the German word for cup, including its article.',
        answers: ['die Tasse'], hint: 'The article is die. The noun begins with T.',
        explanation: 'A cup is die Tasse. The plural is die Tassen.' },
      { id: 'recall-shelf', kind: 'production', prompt: 'Write the German word for shelf, including its article.',
        answers: ['das Regal'], hint: 'The article is das. The noun begins with R.',
        explanation: 'A shelf is das Regal. The plural is die Regale.' },
    ],
  },
  {
    id: 'home-placement', title: 'Place and describe', level: 'A2-extension',
    objectives: ['Understand a destination', 'Describe a spatial location'],
    tasks: [
      { id: 'place-cup', kind: 'spatial', prompt: 'Stell die Tasse auf den Tisch.',
        answers: ['cup-on-table'], hint: 'Choose the position on top of the table.',
        explanation: 'Auf den Tisch expresses the destination of this placement.',
        options: [{ value: 'cup-on-table', label: 'On the table' }, { value: 'cup-under-table', label: 'Under the table' }] },
      { id: 'describe-cup', kind: 'production', prompt: 'Complete: Die Tasse steht … (on the table).',
        answers: ['auf dem Tisch'], hint: 'The location uses dem Tisch.',
        explanation: 'Auf dem Tisch describes the location. Movement alone does not determine case: Ich gehe im Park spazieren also uses dative.' },
    ],
  },
  {
    id: 'home-appointment', title: 'Arrange an appointment', level: 'A1',
    objectives: ['Ask for repetition', 'Confirm an appointment'],
    tasks: [
      { id: 'repair', kind: 'production', prompt: 'Ask the other person to repeat what they said.',
        answers: ['Wie bitte', 'Können Sie das bitte wiederholen', 'Bitte wiederholen Sie das'],
        hint: 'You can start with Wie …',
        explanation: 'Wie bitte? is a natural short request for repetition. This task accepts a few listed phrase variants, not every possible German sentence.' },
      { id: 'confirm', kind: 'production', prompt: 'Confirm Tuesday at ten: Am Dienstag um …',
        answers: ['zehn Uhr', '10 Uhr'], hint: 'Use zehn Uhr or 10 Uhr.',
        explanation: 'Am Dienstag um zehn Uhr confirms Tuesday at ten.' },
    ],
  },
];

export const scene = {
  id: 'home', title: 'Mein Zuhause', version: CONTENT_VERSION,
  reviewStatus: 'draft-awaiting-qualified-german-review',
  // Semantic data only. Coordinates and visual design belong to the separate UI/UX work.
  props: lexicon.map(({ id }) => ({ id, lexicalId: id })),
  anchors: [
    { id: 'cup-on-table', propId: 'tasse', targetId: 'tisch', relation: 'on' },
    { id: 'cup-under-table', propId: 'tasse', targetId: 'tisch', relation: 'under' },
  ],
  missionIds: missions.map(m => m.id),
};

export function catalog() {
  return {
    contentVersion: CONTENT_VERSION,
    reviewStatus: scene.reviewStatus,
    certification: false,
    scenes: [scene], lexicon,
    missions: missions.map(m => ({ ...m, tasks: m.tasks.map(({ answers: _a, hint: _h, explanation: _e, ...task }) => task) })),
  };
}

export function normalizedAnswer(value: string) {
  return value.normalize('NFC').trim().replace(/[.!?]+$/u, '').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('de-DE');
}

export function isCorrect(task: Task, answer: string) {
  return task.answers.some(candidate => normalizedAnswer(candidate) === normalizedAnswer(answer));
}
