/* The shape of the AI-style ban list (`data/prose/ai-style.json`), one schema giving the validator and the type. */

import { z } from 'zod';

export const banListPath = 'data/prose/ai-style.json';

const banEntrySchema = z.strictObject({
  /** Match case-sensitively; the default ignores case. */
  caseSensitive: z.boolean().optional(),
  /** The rule id is `ai-` followed by this. */
  id: z.string().regex(/^[a-z]+(?:-[a-z]+)*$/u),
  /** A regular expression source. */
  pattern: z.string().min(1),
  /** Completes the message after the quoted match, as in `"robust" is a stock word ...`. */
  reason: z.string().min(1),
  /** `prose` (the default) matches anywhere in prose; `heading` only in section headings; `opening` only at the start of a sentence. */
  scope: z.enum(['heading', 'opening', 'prose']).optional(),
  /** Where the entry comes from: a cited page with its snapshot, or the site's own writing rules. */
  source: z.string().min(1),
  suggestion: z.string().min(1),
});

/** The ban list file: an array of entries with unique ids. */
export const banListSchema = z.array(banEntrySchema).refine((entries) => new Set(entries.map((entry) => entry.id)).size === entries.length, 'every entry needs its own id');

export type BanEntry = z.infer<typeof banEntrySchema>;
