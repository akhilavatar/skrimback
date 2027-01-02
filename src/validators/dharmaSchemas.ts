import { z } from "zod";
import { DHARMA_ITEM_ID } from "../services/dharmaService.js";

/** POST /dharma/progress — up to 50 finished item ids at once (a whole Gita chapter fits). */
export const dharmaMarkDoneSchema = z.object({
  items: z.array(z.string().regex(DHARMA_ITEM_ID)).min(1).max(50),
}).strict();

/** PUT /dharma/reflections/:chapter — one private line (empty removes it). */
export const dharmaReflectionSchema = z.object({
  text: z.string().max(280),
}).strict();
