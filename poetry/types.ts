export interface ArtResult {
  rationale: string;
  html: string;
}

/** 'auto' lets the model pick card, carousel or reel based on the text. */
export type ArtType = 'card' | 'carousel' | 'reel' | 'auto';

export interface BrandConfiguration {
  enabled: boolean;
  primaryColor: string;
  secondaryColor: string;
}

export interface HistoryItem {
  id: string;
  text: string;
  result: ArtResult;
  timestamp: number;
}

export type GenerationStatus = 'idle' | 'generating' | 'success' | 'error';