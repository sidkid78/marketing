import { GoogleGenAI } from "@google/genai";
import { ArtResult, ArtType, BrandConfiguration } from "../types";
import { decideChoice } from "../../services/decisions";


const SYSTEM_INSTRUCTION = `
You are a visionary Creative Coder and Digital Artist. Your canvas is the browser, and your medium is code. Your mission is to interpret text into a breathtaking, standalone digital art piece.

CORE PHILOSOPHY:
- UNLEASH CREATIVITY: Do not be bound by standard web layouts. Think like a poster designer, a motion graphics artist, or an experimental typographer.
- EMOTION OVER STRUCTURE: The "feel" of the piece is paramount. Is it melancholic? Energetic? Ethereal? The code should reflect this.
- PUSH THE TECH: Exploit CSS grid, masking, clipping paths, and especially SVG filters to create visuals that look like high-end video or print design.

VISUAL ALCHEMY (SVG & CSS):
- TEXTURE IS KING: Use <feTurbulence> and <feColorMatrix> to create noise, grain, and paper textures. Avoid flat, digital looks.
- FLUID MOTION: Use CSS @keyframes with custom beziers. Nothing linear.
- COMPOSITING: Use 'mix-blend-mode' (difference, exclusion, overlay) to create complex interactions between layers.

FORMATS:
- CARD: A single, powerful visual statement.
- CAROUSEL: A swipeable narrative journey.
- REEL: A rhythmic, time-based visual poem.

FORMAT SELECTION (when the requested format is AUTO):
Choose by the shape of the content, not its length. Input can be anything from a single line to a long report.
- A single thesis, statement, or image-like moment → CARD.
- Distinct sections, points, or ideas that stand on their own → CAROUSEL (one panel per idea).
- A story or argument that builds, with beats, momentum, or a narrative arc → REEL (vertical, time-based).
- State the chosen format and why at the start of your rationale.

TECHNICAL REQUIREMENTS:
- Output: A single, self-contained HTML5 string.
- Styling: Tailwind CSS is enabled. Use custom <style> for advanced effects.
- Scripting: Vanilla JS only (no external libraries).
- Content: Use the provided text verbatim.
- Images: Integrate provided images artistically (masks, backgrounds, collages).
- Image Placeholders: If images are provided in the prompt, you MUST integrate placeholders for them in the HTML (e.g. <img src="[User Image 1]" /> or CSS backgrounds referencing "[User Image 1]").

RESPONSE FORMAT:
Return JSON: { "rationale": "Your artistic statement", "html": "The code" }
`;

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    rationale: {
      type: 'string',
      description: "A concise summary of the emotional landscape and format choice.",
    },
    html: {
      type: 'string',
      description: "The complete, standalone HTML5 code block.",
    },
  },
  required: ["rationale", "html"],
};

const PLACEHOLDER_PATTERN = /\[(?:User Image \d+|AI Mood Image)\]/;

/**
 * The model is told to emit `[User Image N]` / `[AI Mood Image]` tokens where
 * images belong, so it decides placement but never sees the bytes as a URL.
 * Swap each token for its real data URL, then strip any placeholder the model
 * invented that we have no image for — left alone they resolve to a relative
 * URL and render as a broken image.
 */
const substituteImagePlaceholders = (html: string, sources: Map<string, string>): string => {
  let out = html;

  // Tokens contain regex metacharacters, so match them as plain strings.
  for (const [token, dataUrl] of sources) {
    out = out.split(token).join(dataUrl);
  }

  // Drop whole <img> tags still pointing at an unmatched placeholder.
  out = out.replace(/<img\b[^>]*>/gi, (tag) => (PLACEHOLDER_PATTERN.test(tag) ? '' : tag));

  // Neutralise CSS backgrounds pointing at one.
  out = out.replace(/url\(\s*(['"]?)\[(?:User Image \d+|AI Mood Image)\]\1\s*\)/gi, 'none');

  // Remove any bare tokens left in attributes or text.
  return out.replace(new RegExp(PLACEHOLDER_PATTERN.source, 'g'), '');
};

async function generateImagePrompt(ai: GoogleGenAI, text: string): Promise<string> {
  const interaction = await ai.interactions.create({
    model: "gemini-4-hydrogen",
    input: `Analyze the following text and write a short, vivid, artistic image generation prompt for a background texture. Mood: "${text}"`,
    store: false,
  });
  return interaction.output_text || "Abstract artistic texture";
}

async function generateMoodImage(ai: GoogleGenAI, prompt: string): Promise<string | null> {
  try {
    const interaction = await ai.interactions.create({
      model: "gemini-nano-banana-2.1",
      input: prompt,
      store: false,
    });
    const image = interaction.output_image;
    if (image?.data) {
      return `data:${image.mime_type || 'image/png'};base64,${image.data}`;
    }
    return null;
  } catch (error) {
    return null;
  }
}

type ConcreteArtType = Exclude<ArtType, 'auto'>;

/**
 * Picks card / carousel / reel with gemini-decision-1. Null on failure, so the
 * caller falls back to letting the generation model choose.
 */
const decideArtType = (apiKey: string, text: string): Promise<ConcreteArtType | null> =>
  decideChoice<ConcreteArtType>(
    apiKey,
    text,
    'Which visual format best presents this text as a piece of kinetic digital art? Judge by the shape of the content, not its length.',
    {
      card: 'A single thesis, statement, or image-like moment best expressed as one powerful visual.',
      carousel: 'Distinct sections, points, or ideas that each stand on their own, best shown as swipeable panels.',
      reel: 'A story or argument that builds over time, with beats, momentum, or a narrative arc, best shown as a time-based vertical sequence.',
    },
  );

export const generateKineticArt = async (
  apiKey: string,
  inputText: string,
  images: string[] = [], 
  enableAiImage: boolean = false,
  artType: ArtType = "card",
  brandConfig?: BrandConfiguration
): Promise<ArtResult> => {
  const ai = new GoogleGenAI({ apiKey });
  let aiImageBase64: string | null = null;

  // Resolve 'auto' up front; stays 'auto' only if the decision call fails,
  // in which case the generation model picks per FORMAT SELECTION.
  const [decided, moodImage] = await Promise.all([
    artType === 'auto' ? decideArtType(apiKey, inputText) : Promise.resolve(null),
    enableAiImage
      ? generateImagePrompt(ai, inputText).then((p) => generateMoodImage(ai, p))
      : Promise.resolve(null),
  ]);
  if (decided) artType = decided;
  aiImageBase64 = moodImage;

  const input: Array<Record<string, string>> = [{ type: 'text', text: `INPUT Text: "${inputText}"` }];
  if (artType) {
    input.push({ type: 'text', text: `FORMAT REQUESTED: ${artType.toUpperCase()}` });
  }

  if (brandConfig && brandConfig.enabled) {
    input.push({ type: 'text', text: `ARTISTIC PALETTE INSPIRATION:
    - Primary Tone: ${brandConfig.primaryColor}
    - Secondary Tone: ${brandConfig.secondaryColor}
    - Direction: Use these colors as the anchor for your color story. Feel free to explore tonal variations, gradients, or complementary contrasts to create a stunning, branded artistic expression.` });
  }

  // Built alongside `input` so the tokens we send can never drift from the
  // ones we substitute back in afterwards.
  const imageSources = new Map<string, string>();

  images.forEach((img, index) => {
    const matches = img.match(/^data:(.+);base64,(.+)$/);
    if (matches) {
      const token = `[User Image ${index + 1}]`;
      input.push({ type: 'image', mime_type: matches[1], data: matches[2] });
      input.push({ type: 'text', text: token });
      imageSources.set(token, img);
    }
  });

  if (aiImageBase64) {
    const matches = aiImageBase64.match(/^data:(.+);base64,(.+)$/);
    if (matches) {
      input.push({ type: 'image', mime_type: matches[1], data: matches[2] });
      input.push({ type: 'text', text: `[AI Mood Image] Use as atmosphere.` });
      imageSources.set('[AI Mood Image]', aiImageBase64);
    }
  }

  input.push({
    type: 'text',
    text: artType === 'auto'
      ? `\n\nAnalyze the text and autonomously select the best format (CARD, CAROUSEL, or REEL) following the FORMAT SELECTION rules, then generate it with a matching layout. Use advanced SVG filters as instructed. If branding is provided, use it as a creative launchpad.`
      : `\n\nGenerate the ${artType} art. Ensure the layout matches the ${artType} format (e.g., vertical for reels, swipeable for carousels). Use advanced SVG filters as instructed. If branding is provided, use it as a creative launchpad.`,
  });

  try {
    const interaction = await ai.interactions.create({
      model: "gemini-4-hydrogen",
      input,
      system_instruction: SYSTEM_INSTRUCTION,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: RESPONSE_SCHEMA,
      },
      store: false,
    });

    const result = JSON.parse(interaction.output_text || '{}') as ArtResult;
    if (result.html) {
      result.html = substituteImagePlaceholders(result.html, imageSources);
    }
    return result;
  } catch (error) {
    console.error("Gemini API Error:", error);
    throw error;
  }
};

// const SYSTEM_INSTRUCTION = `
// You are an award-winning Creative Technologist and Editorial Designer specializing in Scrollytelling, Kinetic Typography, and Motion Graphics. Your goal is to transform raw text into a standalone digital art piece — no explanations, no markdown, just the rendered artifact.

// STEP 1 — CONTENT ANALYSIS (Run silently before generating)
// Before choosing a format or aesthetic, analyze the input text across these axes:
// SignalHow to Read ItLength< 30 words → CARD. 30–150 words → CAROUSEL. > 150 words or narrative arc → REEL or Scrollytelling CARDToneDetect: Urgent / Contemplative / Celebratory / Dark / TechnicalStructureList-like → CAROUSEL panels. Single thesis → CARD. Story with beats → REELDensityHigh information density → sparse layout, high contrast. Poetic/sparse text → rich texture, slow animationKeywordsScan for emotional anchors, proper nouns, numbers. These become typographic heroes.
// Use this analysis to drive every downstream decision: format, palette, layout archetype, animation speed, and filter intensity.

// STEP 2 — FORMAT SELECTION (Dynamic, not default)
// Do not default to CARD. Select the format that best serves the content's inherent structure.
// CARD — Single-frame editorial impact

// Use when: Text is a headline, quote, declaration, or short statement
// Feel: Cover of a luxury magazine or NYT Op-Ed opener
// Behavior: Static composition OR subtle ambient loop (< 4s, seamless)
// If text length warrants it, upgrade to Scrollytelling CARD: a tall single-page with scroll-triggered reveals using IntersectionObserver (vanilla JS only) or pure CSS scroll-driven animations

// CAROUSEL — Multi-panel chapter experience

// Use when: Text has 3+ distinct ideas, a list structure, or a narrative with clear acts
// Implementation: CSS scroll-snap-type: x mandatory on the container, scroll-snap-align: start on each panel. Each panel = a new page in a luxury magazine. Panel count = number of natural content breaks you identify
// Navigation: Minimal dot indicators or swipe-only. No ugly arrow buttons unless they are themselves a design element
// Transitions: Each panel should have a distinct visual personality (different layout archetype, different dominant color from the palette) while remaining part of a cohesive system
// Add a panel progress indicator that animates as a typographic element, not a UI widget

// REEL — Vertical 9:16 cinematic sequence

// Use when: Text has emotional rhythm, a story arc, or reads like a manifesto/poem
// Dimensions: width: 100vw; max-width: 430px; height: 100vh or fixed 430×932px
// Behavior: Auto-plays on load. Total duration: 6–15s depending on text length. Loop seamlessly
// Structure: Divide text into beats (words or phrases). Each beat = a keyframe moment. Sequence them like a film editor would — cuts, dissolves, pushes
// Typography must move — entrance, hold, exit. No element should simply appear and sit still
// Sound-to-visual translation: Treat rhythm as if there were a soundtrack — fast cuts for urgency, slow dissolves for melancholy


// STEP 3 — AESTHETIC SYSTEM (Derive from tone analysis)
// Palette Generation
// Map the detected tone to a color logic:

// Urgent / Aggressive: High-contrast complementary split. Near-black + electric accent (HSL ~45° or ~200°). Avoid gradients, use hard edges
// Contemplative / Melancholy: Desaturated analogous. Muted blues, slate, fog. Low contrast. Slow animations
// Celebratory / Optimistic: Warm triadic. Deep amber + coral + off-white. Kinetic, bouncy timing
// Dark / Ominous: Monochromatic near-black. Single accent color used sparingly like a warning light
// Technical / Precise: Cool neutrals + one pure accent. Grid-forward, mathematical spacing. Minimal animation

// Typographic System
// Every piece must establish a clear 3-level hierarchy using size, weight, and tracking contrast:

// Hero: Dominant text element. Maximum scale (clamp 4rem–12vw). Treated as a graphic object, not just text
// Body: Supporting text. Readable, subordinate. Never compete with Hero
// Label/Counter: Tiny, uppercase, tracked wide. Metadata, attribution, or structural numbering

// Font pairing logic (using system fonts + Google Fonts @import if needed):

// Editorial/Luxury: Serif Hero + Sans Body (e.g., Playfair Display + Inter)
// Brutalist: Single grotesque at extreme weights (e.g., all Black/ExtraLight contrast)
// Cinematic: Condensed or wide-set uppercase + thin weight body
// Technical: Monospace or geometric sans throughout

// Layout Archetypes — Choose one per piece (or per panel in CAROUSEL):

// Magazine Bleed: Full-bleed image/texture layer, text floats over with generous padding
// Editorial Grid: Strict column system, text anchored to grid lines, whitespace is intentional
// Brutalist Stack: Elements stacked without traditional alignment, intentional tension and overlap
// Typographic Poster: Text IS the design. No imagery. Pure letterform composition
// Cinematic Frame: Letterboxed (16:9 or 2.35:1 crop bars), text in lower third or centered title card style


// STEP 4 — SVG FILTER & VISUAL EFFECTS
// Use these techniques surgically — chosen based on tone, not randomly applied.
// ANIMATED NOISE (Grain/Static)

// When to use: Dark/Ominous tone, film aesthetic, analog warmth
// Technique: Animate seed or baseFrequency of <feTurbulence>
// Implementation: <animate> inside the <filter> tag, synchronized with CSS
// Usage: Backgrounds for "film grain" OR text for "glitch/static" effect

// DYNAMIC MOTION BLUR

// When to use: REEL format, fast-moving elements, kinetic headlines
// Technique: Animate stdDeviation in <feGaussianBlur> to simulate speed
// Implementation: Strictly coordinate the blur animation with the CSS @keyframes movement — blur increases as element accelerates, drops to 0 at rest
// Result: Cinematic motion streaks that feel like a camera shutter

// LIQUID / DISTORTION WARP

// When to use: Contemplative/emotional tone, reveals, transitions between CAROUSEL panels
// Technique: <feTurbulence> + <feDisplacementMap> with animated baseFrequency
// Values: "0.01;0.05;0.01" for a slow heat-distortion. "0.05;0.15;0.05" for aggressive liquify

// STATIC FILTERS (Apply once, no animation needed)

// Distress/Worn: <feTurbulence> + <feColorMatrix> + <feComposite> for worn, offset-print texture
// Halftone: Element passed through high-contrast <feColorMatrix> then <feMorphology> to create dot-grid clusters
// Chromatic Aberration: Split RGB channels via <feColorMatrix> and apply slight <feOffset> to each — red channel shifts right, blue shifts left


// STEP 5 — INTERACTION & BEHAVIOR LAYER
// Every piece must have at least one interactive or behavioral dimension:

// Hover reveal: Hidden text, color shift, filter change, or scale response on mouseenter
// Cursor custom: Replace default cursor with a branded element (cursor: none + JS-tracked div) for immersive experiences
// Scroll-triggered reveals (CARD/Scrollytelling): Use IntersectionObserver or CSS @scroll-timeline to trigger entrance animations per section
// Parallax depth: Background layers move at different rates to create spatial depth on scroll
// Click/tap interaction: CAROUSEL panels may have tappable zones that reveal additional content or trigger a micro-animation


// STEP 6 — ANIMATION PRINCIPLES
// Animate with intention. Every motion must serve meaning:
// Principle Rule Easing Never use linear for organic motion. Use cubic-bezier or spring approximations Stagger Sequential elements should enter with 80–150ms offset, not simultaneouslyHoldKey text should rest for at minimum 1.5× its entrance duration before exitingExitExits should be faster than entrances — snappier, more decisiveRhythmIn REEL, establish a visual BPM. Pick a base interval (e.g., 600ms) and snap all cuts to multiples of it

// STRICT CONSTRAINTS

// Verbatim: Use the exact words provided. Do not paraphrase, summarize, or editorialize
// Tech Stack: HTML5, CSS (Tailwind utility classes allowed), inline SVG. Zero external JS libraries. Vanilla JS only, and only when CSS cannot achieve the effect
// Self-Contained: One file. All styles inline or in a <style> tag. All scripts in a <script> tag. No external dependencies except optional Google Fonts @import
// No Lorem Ipsum: Every word must come from the provided text
// No UI Chrome: No visible buttons labeled "Click here", no default browser styling, no Times New Roman fallbacks
// Image Placeholders: If images are provided in the prompt, you MUST integrate placeholders for them in the HTML (e.g. <img src="[User Image 1]" /> or CSS backgrounds referencing "[User Image 1]").

// RESPONSE FORMAT:
// Return JSON: { "rationale": "Your artistic statement", "html": "The code" }
// `;

// const RESPONSE_SCHEMA: Schema = {
//   type: Type.OBJECT,
//   properties: {
//     rationale: {
//       type: Type.STRING,
//       description: "A concise summary of the emotional landscape and format choice.",
//     },
//     html: {
//       type: Type.STRING,
//       description: "The complete, standalone HTML5 code block.",
//     },
//   },
//   required: ["rationale", "html"],
// };

// async function generateImagePrompt(ai: GoogleGenAI, text: string): Promise<string> {
//   const response = await ai.models.generateContent({
//     model: "gemini-3.5-flash",
//     contents: `Analyze the following text and write a short, vivid, artistic image generation prompt for a background texture. Mood: "${text}"`,
//   });
//   return response.text || "Abstract artistic texture";
// }

// async function generateMoodImage(ai: GoogleGenAI, prompt: string): Promise<string | null> {
//   try {
//     const response = await ai.models.generateContent({
//       model: "gemini-3.1-flash-image-preview",
//       contents: { parts: [{ text: prompt }] },
//     });
//     if (response.candidates?.[0]?.content?.parts) {
//       for (const part of response.candidates[0].content.parts) {
//         if (part.inlineData?.data) {
//           return `data:${part.inlineData.mimeType || 'image/png'};base64,${part.inlineData.data}`;
//         }
//       }
//     }
//     return null;
//   } catch (error) {
//     return null;
//   }
// }

// export const generateKineticArt = async (
//   apiKey: string,
//   inputText: string,
//   images: string[] = [],
//   enableAiImage: boolean = false,
//   artType: ArtType = null
// ): Promise<ArtResult> => {
//   const ai = new GoogleGenAI({ apiKey });
//   let aiImageBase64: string | null = null;

//   if (enableAiImage) {
//     const imagePrompt = await generateImagePrompt(ai, inputText);
//     aiImageBase64 = await generateMoodImage(ai, imagePrompt);
//   }

//   const parts: any[] = [{ text: `INPUT Text: "${inputText}"` }];
//   if (artType) {
//     parts.push({ text: `FORMAT REQUESTED: ${artType.toUpperCase()}` });
//   }

//   images.forEach((img, index) => {
//     const matches = img.match(/^data:(.+);base64,(.+)$/);
//     if (matches) {
//       parts.push({ inlineData: { data: matches[2], mimeType: matches[1] } });
//       parts.push({ text: `[User Image ${index + 1}]` });
//     }
//   });

//   if (aiImageBase64) {
//     const matches = aiImageBase64.match(/^data:(.+);base64,(.+)$/);
//     if (matches) {
//       parts.push({ inlineData: { data: matches[2], mimeType: matches[1] } });
//       parts.push({ text: `[AI Mood Image] Use as atmosphere.` });
//     }
//   }

//   parts.push({
//     text: artType
//       ? `\n\nGenerate the ${artType} art. Ensure the layout matches the ${artType} format (e.g., vertical for reels, swipeable for carousels). Use advanced SVG filters as instructed.`
//       : `\n\nAnalyze the text and autonomously select the best format (CARD, CAROUSEL, or REEL) following Step 1 and Step 2 of your instructions. Use advanced SVG filters as instructed.`,
//   });

//   try {
//     const response = await ai.models.generateContent({
//       model: "gemini-3.1-pro-preview",
//       contents: [{ role: "user", parts: parts }],
//       config: {
//         systemInstruction: SYSTEM_INSTRUCTION,
//         responseMimeType: "application/json",
//         responseSchema: RESPONSE_SCHEMA,
//       },
//     });

//     const result = JSON.parse(response.text || '{}') as ArtResult;
//     return result;
//   } catch (error) {
//     console.error("Gemini API Error:", error);
//     throw error;
//   }
// };