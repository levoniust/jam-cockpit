// How the narrator feels. A mood comes from the menu, from the line itself ("[excited] Here we go!") or from the narrator style.
// tags: for Higgs speech models. how: for speech models that take instructions. rate, pitch: for every other voice (1 = normal).
export const MOODS = {
  warm: { label: 'Warm', tags: '<|emotion:affection|>', how: 'warm and close, like talking to a friend', rate: 0.96, pitch: 0.98 },
  happy: { label: 'Happy', tags: '<|emotion:elation|>', how: 'happy, with a smile in the voice', rate: 1.04, pitch: 1.06 },
  excited: { label: 'Excited', tags: '<|emotion:enthusiasm|>', how: 'excited and full of energy, like a DJ before the drop', rate: 1.1, pitch: 1.1 },
  calm: { label: 'Calm', tags: '<|emotion:contentment|><|prosody:speed_slow|>', how: 'calm, slow and relaxed', rate: 0.88, pitch: 0.96 },
  dreamy: { label: 'Dreamy, amazed', tags: '<|emotion:awe|>', how: 'dreamy and full of wonder', rate: 0.9, pitch: 1.03 },
  playful: { label: 'Playful', tags: '<|emotion:amusement|>', how: 'playful and amused, close to laughing', rate: 1.03, pitch: 1.05 },
  curious: { label: 'Thoughtful, curious', tags: '<|emotion:contemplation|>', how: 'thoughtful and curious', rate: 0.96, pitch: 1.02 },
  proud: { label: 'Proud, triumphant', tags: '<|emotion:pride|>', how: 'proud and triumphant', rate: 0.98, pitch: 1.02 },
  serious: { label: 'Serious, determined', tags: '<|emotion:determination|>', how: 'serious and determined', rate: 0.96, pitch: 0.94 },
  wistful: { label: 'Wistful', tags: '<|emotion:longing|>', how: 'wistful, full of longing', rate: 0.9, pitch: 0.98 },
  sad: { label: 'Sad', tags: '<|emotion:sadness|>', how: 'sad and quiet', rate: 0.86, pitch: 0.92 },
  tense: { label: 'Tense, scared', tags: '<|emotion:fear|>', how: 'tense and a little scared', rate: 1.05, pitch: 1.05 },
  surprised: { label: 'Surprised', tags: '<|emotion:surprise|>', how: 'surprised', rate: 1.05, pitch: 1.12 },
  whisper: { label: 'Whisper', tags: '<|style:whispering|>', how: 'whispering', rate: 0.9, pitch: 0.92 },
  shout: { label: 'Shout', tags: '<|style:shouting|>', how: 'shouting to a big crowd', rate: 1.08, pitch: 1.12 },
};
export const STYLE_MOOD = { 'Late-night radio host': 'warm', 'Calm storyteller': 'calm', 'Excited DJ': 'excited', 'Dry and funny': 'playful', Poet: 'wistful', 'Teacher: explains what is added': 'curious' };
export const EMOTIONS = [['', 'Fits the style'], ['none', 'None (plain voice)'], ...Object.entries(MOODS).map(([k, m]) => [k, m.label])];

// "[excited] Here we go!" -> { mood: 'excited', words: 'Here we go!' }. The words are what people see and hear.
export function readLine(text) {
  const m = String(text ?? '').match(/^\s*\[\s*([a-z][a-z ,-]{0,30})\s*\]\s*(.*)$/is);
  return m ? { mood: m[1].toLowerCase().split(/[\s,]+/).find((w) => w in MOODS) ?? '', words: m[2] } : { mood: '', words: String(text ?? '') };
}
export const words = (text) => readLine(text).words;
export function moodOf(text, { emotion = '', tone = '' } = {}) {
  if (emotion === 'none') return '';
  return emotion in MOODS ? emotion : readLine(text).mood || STYLE_MOOD[tone] || '';
}
