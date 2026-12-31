// Compare consecutive reasoning cycles only. Require repeated vocabulary as
// well as matching word order so a template filled with new facts can progress.
function repeatingCycle(sentences) {
  for (let period = 1; period <= 6 && period * 5 <= sentences.length; period++) {
    const cycles = sentences.slice(-5 * period);
    const first = cycles.slice(0, period).flat();
    if (first.length < 10 || new Set(first).size < 7) continue;
    const vocabulary = new Set(first);
    let matches = true;
    for (let i = 1; i < 5; i++) {
      const next = cycles.slice(i * period, (i + 1) * period).flat();
      if (Math.abs(next.length - first.length) > 2 ||
          (i >= 3 && next.some(word => !vocabulary.has(word)))) {
        matches = false;
        break;
      }
      // Longest common subsequence, bounded by the sentence size limit.
      const row = new Uint16Array(first.length + 1);
      for (const word of next) {
        let diagonal = 0;
        for (let j = 1; j <= first.length; j++) {
          const previous = row[j];
          row[j] = word === first[j - 1] ? diagonal + 1 : Math.max(previous, row[j - 1]);
          diagonal = previous;
        }
      }
      if (row[first.length] < 0.87 * Math.max(first.length, next.length)) {
        matches = false;
        break;
      }
      for (const word of next) vocabulary.add(word);
    }
    if (matches) return true;
  }
  return false;
}

// A few recent sentences/paragraphs, independent of response or context length.
const WINDOW_CHARACTERS = 1536;
const MIN_BLOCK_CHARACTERS = 50;

export function createRepetitionDetector({ reasoning = true, completed = false } = {}) {
  let inline = false, fence = '', line = '', tail = '', sentence = '';
  const sentences = [];
  let recent = '', significantCharacters = 0;
  return {
    // Inspect every character so a large SSE delta cannot hide a loop in its middle.
    push(delta) {
      for (let index = 0; index < delta.length; index++) {
        const char = delta[index];
        if (line.length < 16) line += char;
        tail = (tail + char).slice(-8);
        const marker = line.match(/^\s*(```|~~~)$/)?.[1];
        if (marker && line.length < 16 && (!fence || marker === fence)) fence = fence ? '' : marker;
        if (char === '\n') line = '';
        if (!reasoning && !fence && (tail.endsWith('<think>') || tail.endsWith('</think>'))) {
          inline = tail.endsWith('<think>');
          recent = sentence = '';
          significantCharacters = sentences.length = 0;
          continue;
        }
        // A finished JSON answer cannot run away. Preserve requested repeated
        // output while still inspecting any embedded reasoning.
        if (completed && !reasoning && !inline) continue;
        // Exclude fenced material, markup, data rows and list items from
        // both checks. Never bridge across a structured section.
        if (fence || /[|`{}<>_=\[\]\/\\]/.test(char) || /^\s*(?:[-*+#]|\d+[.)]) /.test(line)) {
          recent = sentence = '';
          significantCharacters = sentences.length = 0;
          continue;
        }
        if (reasoning || inline) {
          if (sentence.length <= 512) sentence += char;
          if (/[.!?。！？\n]/.test(char)) {
            const words = sentence.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
            if (sentence.length > 512 || words.length > 48 || /\p{N}/u.test(sentence)) sentences.length = 0;
            else if (words.length) {
              sentences.push(words);
              if (sentences.length > 30) sentences.shift();
              if (repeatingCycle(sentences)) return { detected: true, text: delta.slice(0, index + 1) };
            }
            sentence = '';
          }
        }
        const extended = recent + char;
        if (/[\p{L}\p{N}]$/u.test(extended.slice(-2))) significantCharacters++;
        if (recent.length === WINDOW_CHARACTERS && /^[\p{L}\p{N}]/u.test(recent.slice(0, 2))) significantCharacters--;
        recent = extended.slice(-WINDOW_CHARACTERS);
        // Skip expensive comparisons for long runs of whitespace/punctuation.
        if (significantCharacters < 60) continue;
        const end = recent.length;
        for (let size = MIN_BLOCK_CHARACTERS; size <= Math.floor(end / 3); size++) {
          if (recent[end - 1] !== recent[end - size - 1] || recent[end - 1] !== recent[end - 2 * size - 1]) continue;
          const block = recent.slice(end - size);
          if (block !== recent.slice(end - 2 * size, end - size) || block !== recent.slice(end - 3 * size, end - 2 * size)) continue;
          // Whitespace and Markdown/table separators are not reasoning paragraphs.
          if ((block.match(/[\p{L}\p{N}]/gu) || []).length < 20) continue;
          // Short repeated labels and padding can also tile a larger block.
          if (new Set(block).size < 4) break;
          if (!reasoning && !inline) {
            if ((block + block).indexOf(block, 1) < MIN_BLOCK_CHARACTERS) break;
            if (new Set(block.toLowerCase().match(/\p{L}+/gu)).size < 6) break;
          }
          return { detected: true, text: delta.slice(0, index + 1) };
        }
      }
      return { detected: false, text: delta };
    },
  };
}
