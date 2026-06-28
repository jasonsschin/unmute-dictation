import { applyVocabularyCorrections, type VocabularyCorrection } from './vocabulary'

/**
 * Special bracketed tokens whisper.cpp emits for non-speech segments.
 * They must be stripped wherever they appear, including mid-transcript when
 * chunked dictation stitches a silent chunk between two spoken ones.
 */
const WHISPER_SENTINELS_RE = /\[\s*(?:BLANK_AUDIO|SILENCE|\*SILENCE\*|MUSIC|INAUDIBLE|NO\s*SPEECH|NOISE|SOUND|APPLAUSE|LAUGHTER)\s*\]/gi

/**
 * Lightweight deterministic cleanup for raw dictation output. No LLM.
 */
export function cleanTranscript(text: string): string {
  if (!text) return ''
  let t = text.replace(/\r/g, '')
  t = t.replace(WHISPER_SENTINELS_RE, ' ').trim()
  if (!t) return ''
  t = t.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n')
  t = t.replace(/[\s]*(?:thanks? for watching[.!]?|please subscribe[.!]?|thank you[.!]?)\s*$/i, '').trim()
  return t
}

/** Join per-chunk transcripts into one clean block. No LLM. */
export function stitchChunks(transcripts: string[]): string {
  const cleaned = transcripts
    .map((t) => t.replace(WHISPER_SENTINELS_RE, ' ').trim())
    .filter(Boolean)
  return cleanTranscript(cleaned.join(' '))
}

export function cleanAndCorrectTranscript(
  text: string,
  corrections: VocabularyCorrection[],
): string {
  return applyVocabularyCorrections(cleanTranscript(text), corrections)
}
