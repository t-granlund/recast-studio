/**
 * search.js — Full-text search across video metadata.
 *
 * No external dependencies. Pure JS.
 *
 * Scoring:
 *   - Each query token that appears in the combined text earns 1 point.
 *   - An exact tag match earns 2 bonus points per tag.
 *   - Results are returned sorted by score descending, filtered to score > 0.
 */

/**
 * Tokenize a string into lowercase words (split on non-alphanumeric).
 * @param {string} text
 * @returns {string[]}
 */
function tokenize(text) {
  if (!text) return [];
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 0);
}

/**
 * Build a combined search corpus string for a video entry.
 * @param {object} video
 * @returns {string}
 */
function corpus(video) {
  return [
    video.title || '',
    video.goal || '',
    video.url || '',
    ...(video.tags || []),
  ].join(' ');
}

/**
 * Search a list of video entries for a given query string.
 *
 * @param {object[]} videos   - Array of video manifest entries.
 * @param {string}   query    - Free-text query string.
 * @returns {object[]}        - Matching videos sorted by relevance (score desc).
 *                              Each entry has an additional `_score` property.
 */
export function search(videos, query) {
  if (!query || !query.trim()) return [];

  const queryTokens = tokenize(query);
  if (queryTokens.length === 0) return [];

  const results = [];

  for (const video of videos) {
    let score = 0;

    // Build corpus tokens once
    const corpusTokens = tokenize(corpus(video));
    const corpusSet = new Set(corpusTokens);

    // Score: token presence in corpus
    for (const qt of queryTokens) {
      if (corpusSet.has(qt)) {
        score += 1;
      }
      // Partial/substring match (e.g. "delta" matches "deltacrown") — half point
      else {
        for (const ct of corpusSet) {
          if (ct.includes(qt) || qt.includes(ct)) {
            score += 0.5;
            break;
          }
        }
      }
    }

    // Bonus: exact tag match (2 pts per matched tag)
    const normalizedTags = (video.tags || []).map((t) => t.toLowerCase().trim());
    for (const qt of queryTokens) {
      if (normalizedTags.includes(qt)) {
        score += 2;
      }
    }

    if (score > 0) {
      results.push({ ...video, _score: score });
    }
  }

  results.sort((a, b) => b._score - a._score);
  return results;
}
