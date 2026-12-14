/**
 * Heuristic spam classifier (Phase 21): a deterministic, dependency-free
 * ensemble of lexical and structural signals. It never removes content;
 * verdicts at or above the review threshold are auto-filed as anonymous
 * reports into the human moderation queue.
 */

export type SpamAction = 'allow' | 'review' | 'block';

export interface SpamInput {
  text: string;
  authorAccountAgeDays?: number | null;
}

export interface SpamVerdict {
  score: number;
  action: SpamAction;
  reasons: string[];
}

/** Verdicts at/above this score are auto-filed into the moderation queue. */
export const SPAM_REVIEW_THRESHOLD = 0.5;
/** Verdicts at/above this score are flagged block-worthy for moderators. */
export const SPAM_BLOCK_THRESHOLD = 0.85;

const SPAMMY_TERMS = [
  'buy now',
  'cheap followers',
  'free money',
  'crypto giveaway',
  'double your',
  'work from home',
  'earn cash fast',
  'click here to win',
  'limited offer',
  'casino bonus',
  'forex signals',
  'telegram channel',
  'onlyfans leak',
  'buy likes',
  'seo services',
  'backlinks cheap',
  'escort service',
  'payday loan',
];

const URL_SHORTENERS = ['bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'ow.ly', 'is.gd', 'buff.ly', 'cutt.ly', 'rebrand.ly', 'shorte.st'];
const SPAMMY_TLDS = ['.xyz', '.top', '.click', '.loan', '.work', '.gq', '.cf', '.tk', '.ml', '.buzz', '.rest'];
const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu;

export function classifySpam(input: SpamInput): SpamVerdict {
  const text = String(input.text ?? '');
  const score = { value: 0 };
  const reasons: string[] = [];
  const add = (weight: number, reason: string) => {
    score.value += weight;
    reasons.push(reason);
  };

  // Structural signals: links.
  const urls = text.match(/https?:\/\/[^\s<>"']+/gi) ?? [];
  if (urls.length >= 3) add(0.3, 'excessive_links:' + urls.length);
  const hosts = urls
    .map((u) => {
      try {
        return new URL(u).hostname.toLowerCase().replace(/^www\./, '');
      } catch {
        return '';
      }
    })
    .filter((h) => h.length > 0);
  if (hosts.some((h) => URL_SHORTENERS.includes(h))) add(0.25, 'url_shortener');
  if (hosts.some((h) => SPAMMY_TLDS.some((t) => h.endsWith(t)))) add(0.2, 'suspicious_tld');

  // Lexical signals.
  const lower = text.toLowerCase();
  const lexHits = SPAMMY_TERMS.filter((t) => lower.includes(t));
  if (lexHits.length > 0) add(Math.min(0.4, 0.2 * lexHits.length), 'spam_lexicon:' + lexHits.slice(0, 3).join('|'));

  // Shouting and character abuse.
  const letters = text.replace(/[^a-zA-Z]/g, '');
  if (letters.length >= 20) {
    const caps = letters.replace(/[^A-Z]/g, '').length / letters.length;
    if (caps > 0.6) add(0.15, 'shouting_caps');
  }
  if (/(.)\1{5,}/.test(text)) add(0.1, 'repeated_characters');
  if (/([!?])\1{2,}/.test(text)) add(0.05, 'excessive_punctuation');

  // Stuffing signals.
  const emojis = text.match(EMOJI_RE) ?? [];
  if (emojis.length >= 10) add(0.15, 'emoji_spam:' + emojis.length);
  const mentions = text.match(/@[a-zA-Z0-9_]+/g) ?? [];
  if (mentions.length > 5) add(0.1, 'mention_stuffing:' + mentions.length);
  const tags = text.match(/#[a-zA-Z0-9_]+/g) ?? [];
  if (tags.length > 5) add(0.1, 'hashtag_stuffing:' + tags.length);

  // Duplicated lines (template/rotated spam).
  const lines = text.split(/\n+/).map((l) => l.trim().toLowerCase()).filter((l) => l.length > 10);
  if (lines.length >= 3 && lines.length - new Set(lines).size >= 2) add(0.15, 'repeated_lines');

  // New-account risk boost.
  const age = input.authorAccountAgeDays;
  if (typeof age === 'number' && age < 1 && urls.length >= 1) add(0.15, 'new_account_with_link');

  const final = Math.round(Math.min(1, Math.max(0, score.value)) * 100) / 100;
  const action: SpamAction = final >= SPAM_BLOCK_THRESHOLD ? 'block' : final >= SPAM_REVIEW_THRESHOLD ? 'review' : 'allow';
  return { score: final, action, reasons };
}
