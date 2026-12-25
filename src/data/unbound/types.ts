// Copy of skrimfront src/lib/unbound (India Unbound round 19): keep in step with the app.
/**
 * India Unbound — what a case is made of. A case is a full investigation in
 * 5 stages (15 to 30 minutes), and saves after every stage:
 *   1 the scene      find clues where it happened
 *   2 the leads      follow the clues to places in the city, question witnesses
 *   3 the suspects   question 3 to 5 suspects, catch the lie, name the culprit
 *   4 the move       stake-out, raid, rescue or chase, with fights, ending in arrest
 *   5 court          put the evidence in order and answer the defence lawyer
 * Text in a case is English words or i18n keys (round 20 adds 4 languages).
 */
export type Stage = 1 | 2 | 3 | 4 | 5;
export const STAGES: Stage[] = [1, 2, 3, 4, 5];

export type PlaceKind =
  | 'hq' | 'shop' | 'home' | 'office' | 'warehouse' | 'chawl' | 'tea' | 'garage' | 'station' | 'dock'
  | 'clinic' | 'chemist' | 'studio' | 'creek' | 'site' | 'market' | 'court' | 'bank' | 'hotel' | 'yard' | 'school' | 'park';

export interface Place {
  id: string;
  name: string;
  kind: PlaceKind;
  /** where it is in the district (metres), filled by the city maker */
  x?: number; z?: number;
}

/** Who helps read a clue (round 11). */
export type Tool = 'forensic' | 'cyber' | 'social';

export interface Clue {
  id: string;
  /** a kind from the case maker's list (round 12): 'receipt', 'footprint', 'cctv', … */
  kind: string;
  /** what the player reads when they find it */
  text: string;
  /** where it is found */
  place: string;
  /** the stage it belongs to (1 scene, 2 leads, 3 suspects) */
  stage: 1 | 2 | 3;
  /** needed in court */
  key?: boolean;
  /** shows blood (hidden with "Show blood" off: the text changes to a plain stain) */
  blood?: boolean;
  /** a team member must read it before it counts */
  tool?: Tool;
  /** what finding it opens: other clue, witness, suspect or place ids */
  opens?: string[];
  /** CCTV footage: who to look for (round 6 puzzle) */
  look?: { top: Colour; carry?: 'box' | 'bag' | 'none'; time: string };
  /** phone records: the call to find (round 6 puzzle) */
  call?: { time: string; last: string };
}

export type Colour = 'blue' | 'red' | 'green' | 'yellow' | 'white' | 'black' | 'grey' | 'orange';

export interface Question {
  id: string;
  text: string;
  answer: string;
  /** what the answer opens */
  opens?: string[];
}

export interface Witness {
  id: string;
  name: string;
  role: string;
  place: string;
  questions: Question[];
  /** shy witnesses talk only with the social worker (round 11) */
  shy?: boolean;
}

export interface Suspect {
  id: string;
  name: string;
  role: string;
  place: string;
  /** what they say about where they were */
  story: string;
  guilty: boolean;
  /** the clue that breaks their story (the culprit) or proves it (the others) */
  proof: string;
  /** what they say when shown the proof */
  caught: string;
  motive?: string;
  /** questions to put to them in stage 3 (answers can open clues and places) */
  questions?: Question[];
  /** how they act: calm, nervous or angry (shown in the interview) */
  manner?: 'calm' | 'nervous' | 'angry';
}

export type FoeKind = 'goon' | 'bruiser' | 'runner' | 'knife' | 'armed' | 'boss';

export interface FightDef { foes: FoeKind[]; place: string }

export interface MoveDef {
  kind: 'raid' | 'chase' | 'stakeout' | 'rescue' | 'evacuate';
  place: string;
  text: string;
  fights: FightDef[];
  chase?: 'foot' | 'road' | 'boat';
  /** people to bring out safely (rescues), or crowds to guide out (evacuations) */
  rescue?: number;
  /** devices to make safe before anything happens (district 10) */
  defuse?: number;
}

export interface CourtQ {
  id: string;
  /** the defence lawyer's question */
  text: string;
  /** the clue that answers it */
  answer: string;
}

export interface CaseDef {
  n: number;
  district: number;
  /** the crime kind from the case maker's list */
  kind: string;
  title: string;
  brief: string;
  seed: number;
  /** a story mission: the story's id and its part (1 to 8; 9 is the district finale) */
  story?: { id: string; part: number };
  challenge?: boolean;
  /** endless case number (round 19): practice after the last case, no coins */
  endless?: number;
  /** challenge cases: close it within this many seconds for 3 stars */
  limit?: number;
  boss?: boolean;
  finale?: boolean;
  /** where the case starts (the scene) */
  scene: string;
  places: Place[];
  clues: Clue[];
  witnesses: Witness[];
  suspects: Suspect[];
  move: MoveDef;
  /** evidence for court, in the right order */
  evidence: string[];
  court: CourtQ[];
  /** real help information shown at the end */
  helpline?: 'childline' | 'cyber';
  /** a gentle twist line shown when it happens */
  twist?: string;
  /** what's found at the start: places, witnesses, suspects or clues known from the case file */
  start: string[];
}
