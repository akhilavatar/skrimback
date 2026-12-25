import { DISTRICT_SIZE } from './districts.js';
export const MEMBERS = [
    { tool: 'forensic', name: 'Dr. Venkat Rao', role: 'Forensic officer', emoji: '🧪', joins: 3, colour: '#0ea5e9' },
    { tool: 'cyber', name: 'Farah Sheikh', role: 'Cyber expert', emoji: '💻', joins: 11, colour: '#a855f7' },
    { tool: 'social', name: 'Meena Joseph', role: 'Social worker', emoji: '🤝', joins: 21, colour: '#22c55e' },
];
export const memberOf = (tool) => MEMBERS.find((m) => m.tool === tool);
/** Who is on the team for this case (cases in later districts have everyone). */
export function teamFor(caseNo) {
    if (caseNo > DISTRICT_SIZE)
        return MEMBERS.map((m) => m.tool);
    return MEMBERS.filter((m) => caseNo >= m.joins).map((m) => m.tool);
}
/** Member's level 1..10: up one every 100 cases after joining. */
export function levelOf(tool, caseNo) {
    const m = memberOf(tool);
    if (caseNo < m.joins)
        return 0;
    return Math.min(10, 1 + Math.floor((caseNo - m.joins) / 100));
}
/** Case time a member's task takes (seconds): 90 at level 1, 45 at level 10. */
export const taskSeconds = (level) => Math.round(90 - (Math.max(1, level) - 1) * 5);
/** The member who has just joined at this case, if any (for the "new on the team" card). */
export const joinsAt = (caseNo) => MEMBERS.find((m) => m.joins === caseNo) ?? null;
