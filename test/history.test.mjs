import assert from 'node:assert/strict';
import test from 'node:test';
import { historyEntry, reviewWords } from '../public/history.mjs';

const clip = new Blob(['audio'], { type: 'audio/webm' });
const turn = { question: 'Báwo ni?', translation: 'Comment vas-tu ?', answer: 'Mo wà dáadáa' };
const session = {
 id: '123', date: 1700000000000, theme: 'intro', turns: [turn],
 recordings: new Map([[0, { blob: clip, offset: 0.5 }]]), questions: new Map([[0, clip]]),
};
const report = { summary: 'Bravo', vocabulary: [{ yo: 'ẹja', fr: 'poisson', source: 'poisson' }] };

test('history preserves the report and keeps audio only with consent', () => {
 const withoutAudio = historyEntry(session, report);
 assert.deepEqual(withoutAudio.turns, [turn]);
 assert.equal(withoutAudio.report, report);
 assert.equal(withoutAudio.recordings.size, 0);
 assert.equal(withoutAudio.questions.size, 0);
 const withAudio = historyEntry({ ...session, keepAudio: true }, report);
 assert.equal(withAudio.recordings.get(0).blob, clip);
 assert.equal(withAudio.recordings.get(0).offset, 0.5);
 assert.equal(withAudio.questions.get(0), clip);
});

test('review keeps recent unique words, including distinctions between tones', () => {
 const older = { vocabulary: [
  { yo: 'ẸJA'.normalize('NFD'), fr: 'poisson', source: 'fish' },
  { yo: 'ẹ̀ja', fr: 'exemple distinct', source: 'example' },
 ] };
 assert.deepEqual(reviewWords([{ report }, { report: older }, {}]), [
  report.vocabulary[0], older.vocabulary[1],
 ]);
});
