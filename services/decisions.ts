/**
 * Minimal client for the Gemini Decisions API (gemini-decision-1).
 *
 * The model returns calibrated probabilities for yes/no ("noul"), choice and
 * rubric score questions, with zero output tokens ($0.10 / 1M input). It is
 * meant for judgments code branches on, not for text.
 *
 * Called over REST because `ai.decisions` needs @google/genai 3.2+ and this
 * repo is on 2.x. Every helper resolves to null on failure so callers can
 * treat a decision as an optional enhancement.
 */

const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta/decisions';
export const DECISION_MODEL = 'gemini-decision-1';

export type DecisionQuestion =
  | {
      type: 'noul';
      instructions: string;
      criteria?: { true_description: string; false_description: string };
    }
  | {
      type: 'choice';
      instructions: string;
      /** Option id → when it applies. Keys are sorted alphabetically by the API. */
      criteria: Record<string, string>;
    }
  | {
      type: 'score';
      instructions: string;
      /** Level descriptions, lowest to highest (2–10 recommended). */
      criteria: string[];
    };

export type DecisionAnswer =
  | { type: 'noul'; noul: number; confidence: number }
  | { type: 'choice'; choice: string; probabilities: Record<string, number>; confidence: number }
  | {
      type: 'score';
      score: number;
      probabilities: Record<string, number>;
      legend: Record<string, string>;
      confidence: number;
    };

export async function decide(
  apiKey: string,
  input: string,
  questions: Record<string, DecisionQuestion>,
): Promise<Record<string, DecisionAnswer> | null> {
  if (!apiKey) return null;
  try {
    const res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ model: DECISION_MODEL, input, questions }),
    });
    if (!res.ok) {
      console.warn('Decisions API error:', res.status, await res.text().catch(() => ''));
      return null;
    }
    const data = await res.json();
    return (data?.answers as Record<string, DecisionAnswer>) ?? null;
  } catch (error) {
    console.warn('Decisions API request failed:', error);
    return null;
  }
}

/** Picks one option; null if the call fails or returns an unknown option. */
export async function decideChoice<T extends string>(
  apiKey: string,
  input: string,
  instructions: string,
  criteria: Record<T, string>,
): Promise<T | null> {
  const answers = await decide(apiKey, input, { pick: { type: 'choice', instructions, criteria } });
  const answer = answers?.pick;
  if (answer?.type !== 'choice') return null;
  return answer.choice in criteria ? (answer.choice as T) : null;
}

/**
 * Scores the input against several rubrics in one call and returns the mean,
 * normalised to 0–100. Each rubric's score is divided by its top level index
 * so rubrics with different level counts weigh equally.
 */
export async function scoreAgainstRubrics(
  apiKey: string,
  input: string,
  rubrics: Record<string, { instructions: string; levels: string[] }>,
): Promise<number | null> {
  const questions: Record<string, DecisionQuestion> = {};
  for (const [key, r] of Object.entries(rubrics)) {
    questions[key] = { type: 'score', instructions: r.instructions, criteria: r.levels };
  }
  const answers = await decide(apiKey, input, questions);
  if (!answers) return null;

  const normalised: number[] = [];
  for (const [key, r] of Object.entries(rubrics)) {
    const a = answers[key];
    if (a?.type === 'score' && r.levels.length > 1) {
      normalised.push(a.score / (r.levels.length - 1));
    }
  }
  if (normalised.length === 0) return null;
  return Math.round((normalised.reduce((s, n) => s + n, 0) / normalised.length) * 100);
}
