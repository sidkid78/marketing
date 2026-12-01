import { GoogleGenAI } from "@google/genai";
import { TweetDraft, VisualConcept } from "../types";
import { scoreAgainstRubrics } from "../../services/decisions";

const getApiKey = () =>
  process.env.NEXT_PUBLIC_GEMINI_API_KEY || process.env.NEXT_PUBLIC_API_KEY || '';

// Helper to get client with correct key
const getClient = () => {
  const apiKey = getApiKey();
  if (!apiKey) {
    console.warn("API Key is missing in environment variables.");
  }
  return new GoogleGenAI({ apiKey });
};

const TWEET_RUBRICS = {
  brand_voice: {
    instructions: 'How well does this post match the voice of HOMEase | AI: professional, knowledgeable, empathetic, and innovative, speaking to aging-in-place and AgeTech in Austin, TX?',
    levels: [
      'Off-brand: wrong tone, salesy, flippant, or off-topic.',
      'Partly on-brand but generic or uneven in tone.',
      'On-brand and on-topic.',
      'Distinctly on-brand; sounds like a credible thought leader.',
    ],
  },
  value: {
    instructions: 'How much useful insight does this post give the reader?',
    levels: [
      'No real insight; filler or pure promotion.',
      'Some value but mostly surface-level.',
      'A clear, useful takeaway.',
      'A specific, memorable insight worth sharing.',
    ],
  },
};

/** Adds a quality_score to each draft. Order is preserved (threads depend on it). */
const scoreDrafts = (drafts: TweetDraft[]): Promise<TweetDraft[]> =>
  Promise.all(
    drafts.map(async (draft) => {
      const input = `${draft.content}\n\n${(draft.hashtags ?? []).join(' ')}`;
      const score = await scoreAgainstRubrics(getApiKey(), input, TWEET_RUBRICS);
      return score === null ? draft : { ...draft, quality_score: score };
    }),
  );

const SYSTEM_INSTRUCTION = `
You are the Senior Social Media Manager for HOMEase | AI, an Austin-based AgeTech company focused on aging-in-place trends, home safety, and universal design. 
Your tone is professional, knowledgeable, empathetic, and innovative.
You are targeting the Austin, TX market.
Key topics: AgeTech, AgingInPlace, SeniorLiving, HomeSafety, SmartHome, Universal Design.
`;

export const generateTweetContent = async (topic: string, format: 'single' | 'thread'): Promise<TweetDraft[]> => {
  const prompt = `
    Create content for Twitter/X about: "${topic}".
    Format: ${format === 'thread' ? 'A thread of 3 connected tweets' : 'A single punchy tweet'}.
    Include relevant hashtags like #AustinTX #AgeTech.
    Focus on thought leadership and value.
  `;

  try {
    const ai = getClient();
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: prompt,
      system_instruction: SYSTEM_INSTRUCTION,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              content: { type: 'string' },
              hashtags: { type: 'array', items: { type: 'string' } },
              type: { type: 'string', enum: ['statistic', 'infographic_caption', 'reply', 'thread'] }
            }
          }
        }
      },
      store: false,
    });

    const text = interaction.output_text || "";

    if (!text) return [];
    return scoreDrafts(JSON.parse(text) as TweetDraft[]);
  } catch (error) {
    console.error("Error generating tweets:", error);
    return [];
  }
};

export const generateVisualConcept = async (concept: string): Promise<VisualConcept | null> => {
  try {
    const ai = getClient();
    // Step 1: Generate the image description and actual image
    const imagePrompt = `A clean, modern, minimalist infographic style illustration suitable for a tech company called HOMEase | AI. The subject is: ${concept}. Use a color palette of blues, whites, and soft grays. High quality, professional vector art style.`;

    const interaction = await ai.interactions.create({
      model: 'gemini-nano-banana-2.1',
      input: imagePrompt,
      store: false,
    });

    let imageBase64: string | undefined;
    let description = "Generated visual concept for " + concept;

    // The model may emit both an image and accompanying text.
    for (const step of interaction.steps ?? []) {
      if (step.type !== 'model_output') continue;
      for (const block of step.content ?? []) {
        if (block.type === 'image' && block.data) {
          imageBase64 = block.data;
        } else if (block.type === 'text' && block.text) {
          description = block.text;
        }
      }
    }

    return {
      description,
      imageBase64
    };

  } catch (error) {
    console.error("Error generating visual:", error);
    return null;
  }
};

export const analyzeAndReply = async (incomingTweet: string): Promise<string> => {
  try {
    const ai = getClient();
    const prompt = `
      A user posted this tweet: "${incomingTweet}".
      Draft a professional, engaging reply from HOMEase | AI. 
      If it's a question, answer helpfully. If it's news, express interest or add an insight.
      Keep it under 280 characters.
    `;

    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: prompt,
      system_instruction: SYSTEM_INSTRUCTION,
      store: false,
    });

    return interaction.output_text || "Could not generate reply.";
  } catch (error) {
    console.error("Error generating reply:", error);
    return "Error generating reply.";
  }
};
