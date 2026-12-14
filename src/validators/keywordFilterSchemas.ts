// -----------------------------------------------------------------------------
// Input validation for the Keyword Filters / Hidden Words REST routes
// (src/privacySettingsRegistry.ts). Same conventions as
// src/validators/privacySchemas.ts: plain zod object schemas, safeParse.
//
// A "keyword"/"word" here is a single, short, user-supplied string — bounded
// at 100 chars (generous for any real word/short phrase; this is a
// substring filter, not a free-text field) and required non-empty after
// trimming. Lowercasing happens at the service layer (keywordFilterService.ts),
// not here — this schema only validates shape/length.
// -----------------------------------------------------------------------------

import { z } from "zod";

const wordSchema = z.string().trim().min(1).max(100);

export const addKeywordFilterSchema = z.object({ keyword: wordSchema });
export const keywordFilterParamSchema = z.object({ keyword: wordSchema });

export const addHiddenWordSchema = z.object({ word: wordSchema });
export const hiddenWordParamSchema = z.object({ word: wordSchema });

export type AddKeywordFilterBody = z.infer<typeof addKeywordFilterSchema>;
export type KeywordFilterParam = z.infer<typeof keywordFilterParamSchema>;
export type AddHiddenWordBody = z.infer<typeof addHiddenWordSchema>;
export type HiddenWordParam = z.infer<typeof hiddenWordParamSchema>;
