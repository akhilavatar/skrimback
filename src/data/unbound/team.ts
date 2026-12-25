// Copy of skrimfront src/lib/unbound (India Unbound round 19): keep in step with the app.
/**
 * India Unbound — the officer's team. Three made-up colleagues join in
 * district 1 and get better as the cases go on:
 * - Forensic officer (joins at case 3): reads fingerprints, matches shoe and
 *   tyre marks, tests fake goods.
 * - Cyber expert (joins at case 11): traces numbers, unlocks phones, spots
 *   fake websites.
 * - Social worker (joins at case 21): calms scared witnesses, looks after
 *   people found in rescues and missing-person cases.
 * Before someone joins, the clues that need them count straight away. Once
 * they're on the team, those clues need their skill (a short task), which is
 * where much of the case's thinking happens. Each member's level goes up
 * every 100 cases (up to 10), and a higher level means the task takes less
 * case time.
 */
import type { Tool } from './types.js';
import { DISTRICT_SIZE } from './districts.js';

export interface Member { tool: Tool; name: string; role: string; emoji: string; joins: number; colour: string }
export const MEMBERS: Member[] = [
  { tool: 'forensic', name: 'Dr. Venkat Rao', role: 'Forensic officer', emoji: '🧪', joins: 3, colour: '#0ea5e9' },
  { tool: 'cyber', name: 'Farah Sheikh', role: 'Cyber expert', emoji: '💻', joins: 11, colour: '#a855f7' },
  { tool: 'social', name: 'Meena Joseph', role: 'Social worker', emoji: '🤝', joins: 21, colour: '#22c55e' },
];
export const memberOf = (tool: Tool) => MEMBERS.find((m) => m.tool === tool)!;

/** Who is on the team for this case (cases in later districts have everyone). */
export function teamFor(caseNo: number): Tool[] {
  if (caseNo > DISTRICT_SIZE) return MEMBERS.map((m) => m.tool);
  return MEMBERS.filter((m) => caseNo >= m.joins).map((m) => m.tool);
}
/** Member's level 1..10: up one every 100 cases after joining. */
export function levelOf(tool: Tool, caseNo: number): number {
  const m = memberOf(tool);
  if (caseNo < m.joins) return 0;
  return Math.min(10, 1 + Math.floor((caseNo - m.joins) / 100));
}
/** Case time a member's task takes (seconds): 90 at level 1, 45 at level 10. */
export const taskSeconds = (level: number) => Math.round(90 - (Math.max(1, level) - 1) * 5);
/** The member who has just joined at this case, if any (for the "new on the team" card). */
export const joinsAt = (caseNo: number) => MEMBERS.find((m) => m.joins === caseNo) ?? null;
