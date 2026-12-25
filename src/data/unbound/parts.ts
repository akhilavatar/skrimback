// Copy of skrimfront src/lib/unbound (India Unbound round 19): keep in step with the app.
/**
 * India Unbound — the parts the case maker builds cases from.
 * 25 crime kinds, 60 roles × 5 ways of lying (300 suspect types), alibis,
 * lead clues, 40 twists. Crime is never the reward; victims are respected;
 * the missing person is always found safe; a body is covered and never shown.
 * Slots in {braces} are filled in by the maker: {victim}, {item}, {scene},
 * {culprit}, {cplace}, {lead}, {time}, {colour}, {n}.
 */
import type { PlaceKind } from './types.js';

export type ChaseKind = 'foot' | 'road' | 'boat';
export interface ClueT { kind: string; text: string; tool?: 'forensic' | 'cyber' | 'social'; blood?: boolean }
export interface Crime {
  id: string;
  titles: string[];
  brief: string;
  scene: PlaceKind;
  victim: string;
  items: string[];
  sceneClues: ClueT[];
  leadClues: ClueT[];
  proof: string[];
  motives: string[];
  confess: string;
  move: ('raid' | 'chase' | 'stakeout' | 'rescue')[];
  chase: ChaseKind[];
  leads: PlaceKind[];
  helpline?: 'childline' | 'cyber';
  /** which districts use it most (1 to 10) */
  home: number[];
}

export const CRIMES: Crime[] = [
  { id: 'theft', titles: ['The missing {item}', 'Gone from {scene}'], brief: 'Early this morning, {item} vanished from {scene}. {victim}, the owner, wants it back and wants to know who.', scene: 'shop', victim: 'shop owner', items: ['the cash box', 'a tray of gold bangles', 'the day’s takings', 'a box of new phones'],
    sceneClues: [{ kind: 'lock', text: 'The lock wasn’t forced: whoever came in had a key or knew the trick of it.' }, { kind: 'footprint', text: 'Shoe prints in the dust by the back door, a worn heel on the left foot.', tool: 'forensic' }, { kind: 'wrapper', text: 'A paper twist from {lead}, dropped by the counter.' }, { kind: 'stain', text: 'Fresh grease on the shelf where {item} was kept.' }, { kind: 'glove', text: 'A torn cotton glove behind the door.' }],
    leadClues: [{ kind: 'sale', text: 'A pawn slip at {lead}: someone sold part of {item} yesterday, signed “{culprit}”.' }, { kind: 'note', text: 'A note in a drawer at {lead}: “Back door key — copy ready, collect Thursday.”' }],
    proof: ['{item}, wrapped in a gunny bag, hidden at {cplace}.', 'Part of {item} in a biscuit tin at {cplace}.'], motives: ['debts', 'a grudge against the owner', 'gambling losses'], confess: 'Fine. I took it. I needed the money, and nobody was meant to get hurt.',
    move: ['chase', 'raid'], chase: ['foot'], leads: ['tea', 'garage', 'market', 'shop'], home: [1, 7, 9] },
  { id: 'chain', titles: ['The chain snatcher of {scene}', 'Snatched at dusk'], brief: 'A bike rider snatched {victim}’s gold chain near {scene} at dusk. She’s shaken but not hurt. Find the rider.', scene: 'market', victim: 'retired teacher', items: ['a gold chain'],
    sceneClues: [{ kind: 'tyre', text: 'Fresh tyre marks where a bike skidded on the kerb.', tool: 'forensic' }, { kind: 'button', text: 'A shirt button, torn off in the struggle.' }, { kind: 'witness note', text: 'A flower seller scribbled half a number plate on a newspaper: MH 01 …{n}.' }, { kind: 'helmet', text: 'A cheap helmet visor, cracked, in the gutter.' }],
    leadClues: [{ kind: 'garage', text: 'A job card at {lead}: a bike with a matching plate brought in for a new visor this morning.' }, { kind: 'jeweller', text: 'A melted gold piece at {lead}, weighed in this morning.' }],
    proof: ['The chain, broken, in a matchbox at {cplace}.'], motives: ['online betting debts', 'easy money'], confess: 'I didn’t think she’d fall. I just wanted the chain.', move: ['chase'], chase: ['road', 'foot'], leads: ['garage', 'shop', 'tea'], home: [1, 3, 7] },
  { id: 'breakin', titles: ['Break-in at {scene}', 'The open window'], brief: 'While {victim}’s family was at a wedding, someone broke into their home at {scene} and took {item}.', scene: 'home', victim: 'family', items: ['jewellery and cash', 'a laptop and savings', 'the wedding gold'],
    sceneClues: [{ kind: 'window', text: 'The bathroom window grille was unscrewed from outside, neatly.' }, { kind: 'fingerprint', text: 'Clear fingerprints on the cupboard handle.', tool: 'forensic' }, { kind: 'cigarette', text: 'Beedi stubs under the stairs: someone waited here a long time.' }, { kind: 'mud', text: 'Red mud on the floor, the kind from the building site nearby.' }],
    leadClues: [{ kind: 'tools', text: 'A screwdriver set at {lead}, one bit missing, matching the screws on the grille.' }, { kind: 'roster', text: 'The work roster at {lead}: one worker took leave on the night of the wedding.' }],
    proof: ['{item}, in a school bag at {cplace}.'], motives: ['knew the family was away', 'debts'], confess: 'I saw the wedding card on their door. I knew nobody would be home.', move: ['raid', 'chase'], chase: ['foot'], leads: ['site', 'chawl', 'shop'], home: [1, 5, 10] },
  { id: 'otp', titles: ['The bank “helpline” call', 'Fake call, real money'], brief: '{victim} got a call from a “bank officer”, shared an OTP, and lost ₹{n},000. Trace the caller.', scene: 'home', victim: 'pensioner', items: ['the savings'], helpline: 'cyber',
    sceneClues: [{ kind: 'phone', text: 'The call log: a mobile number calling three times in ten minutes.', tool: 'cyber' }, { kind: 'sms', text: 'An SMS with a link to a fake bank page.', tool: 'cyber' }, { kind: 'note', text: 'A notepad where {victim} wrote the “officer’s” name: “Mr Sharma, KYC dept”.' }],
    leadClues: [{ kind: 'sim', text: 'SIM shop records at {lead}: the number was bought with a borrowed ID by “{culprit}”.' }, { kind: 'atm', text: 'ATM camera at {lead}: the money was taken out in cash at night.' }],
    proof: ['Six phones and a list of pensioners’ numbers at {cplace}.'], motives: ['quick money', 'a call centre racket'], confess: 'It’s only words on a phone. I never thought of them as real people.', move: ['raid', 'stakeout'], chase: ['foot', 'road'], leads: ['shop', 'bank', 'office'], home: [2, 7, 10] },
  { id: 'loanapp', titles: ['The loan app threats', 'Pay or be shamed'], brief: '{victim} took a small loan from a phone app. Now strangers send threats and morphed photos to her contacts. Find who runs it.', scene: 'home', victim: 'nurse', items: ['her peace of mind'], helpline: 'cyber',
    sceneClues: [{ kind: 'app', text: 'The loan app asks for every contact and photo on the phone.', tool: 'cyber' }, { kind: 'chat', text: 'Threat messages, all sent between 9 and 11 at night.', tool: 'cyber' }, { kind: 'upi', text: 'The repayments went to a UPI id with a shop’s name.' }],
    leadClues: [{ kind: 'office', text: 'A rented room at {lead}, paid for in cash by “{culprit}”.' }, { kind: 'router', text: 'The Wi-Fi at {lead} matches the network the threats came from.', tool: 'cyber' }],
    proof: ['Laptops with the app’s back end and the threat scripts at {cplace}.'], motives: ['greed'], confess: 'The app made money every day. I didn’t care how.', move: ['raid'], chase: ['foot'], leads: ['office', 'shop', 'hotel'], home: [2, 10] },
  { id: 'biketheft', titles: ['The vanishing bikes', 'Gone in two minutes'], brief: 'Bikes keep disappearing from outside {scene}. Tonight {victim}’s went. Follow it.', scene: 'station', victim: 'delivery rider', items: ['the bike'],
    sceneClues: [{ kind: 'lock', text: 'A cut steering lock, done with a proper tool, not a stone.' }, { kind: 'cctv', text: 'The parking camera shows a man in a {colour} shirt pushing a bike out.' }, { kind: 'token', text: 'A parking token from {lead}, dropped by the stand.' }],
    leadClues: [{ kind: 'parts', text: 'Stripped bike parts at {lead}, engine numbers scratched off.' }, { kind: 'buyer', text: 'A buyer’s list at {lead}: bikes sold “without papers” by {culprit}.' }],
    proof: ['Four stolen bikes, one of them {victim}’s, at {cplace}.'], motives: ['a resale racket'], confess: 'Bikes are easy. Nobody looks twice at a man pushing one.', move: ['chase', 'raid'], chase: ['road'], leads: ['garage', 'yard', 'shop'], home: [3, 9] },
  { id: 'cartheft', titles: ['The stolen car', 'Missing from {scene}'], brief: 'A car went missing from {scene} overnight. {victim} needs it for work. Find it before it’s cut up for parts.', scene: 'yard', victim: 'taxi owner', items: ['the car'],
    sceneClues: [{ kind: 'glass', text: 'Glass from a small window, broken from outside.' }, { kind: 'tyre', text: 'Tyre marks turning towards the highway.', tool: 'forensic' }, { kind: 'device', text: 'A key-signal copier, the size of a matchbox, dropped in the dark.', tool: 'cyber' }],
    leadClues: [{ kind: 'toll', text: 'The toll booth photo at {lead}: the car went through at 2 AM with false plates.' }, { kind: 'paint', text: 'Fresh paint on a car at {lead}, the old colour showing underneath.' }],
    proof: ['The car, half-painted, inside {cplace}.'], motives: ['a chop-shop gang'], confess: 'They pay per car. I just drive them out.', move: ['chase'], chase: ['road'], leads: ['garage', 'yard', 'site'], home: [3] },
  { id: 'fakegoods', titles: ['The fake brand shoes', 'Too cheap to be real'], brief: 'Shops near {scene} are selling “branded” goods that fall apart in a week. {victim} complained and was threatened. Find where they’re made.', scene: 'market', victim: 'customer', items: ['fake branded goods'],
    sceneClues: [{ kind: 'label', text: 'The labels are spelt wrong, and the stitching is glue.', tool: 'forensic' }, { kind: 'bill', text: 'A bill with no shop name, just a phone number.' }, { kind: 'box', text: 'Shoe boxes printed with a godown address.' }],
    leadClues: [{ kind: 'printer', text: 'A label printer at {lead}, still warm.' }, { kind: 'ledger', text: 'A ledger at {lead}: deliveries signed by {culprit}.' }],
    proof: ['A room full of fake goods and the moulds at {cplace}.'], motives: ['profit'], confess: 'People wanted cheap brands. I gave them what they wanted.', move: ['raid'], chase: ['foot'], leads: ['warehouse', 'shop'], home: [1, 5, 8] },
  { id: 'fakemeds', titles: ['The bitter medicine', 'Pills that don’t heal'], brief: 'Patients at {scene} aren’t getting better. {victim} found the tablets are fake. Find who makes them.', scene: 'clinic', victim: 'doctor', items: ['fake medicines'],
    sceneClues: [{ kind: 'strip', text: 'The tablet strips have a batch number that doesn’t exist.', tool: 'forensic' }, { kind: 'invoice', text: 'An invoice from a supplier nobody has heard of.' }, { kind: 'test', text: 'The tablets dissolve in seconds: chalk and sugar.', tool: 'forensic' }],
    leadClues: [{ kind: 'press', text: 'A tablet press at {lead}, with chalk dust everywhere.' }, { kind: 'van', text: 'Delivery records at {lead}: boxes driven out at night by {culprit}.' }],
    proof: ['Thousands of fake strips and the printing plates at {cplace}.'], motives: ['greed'], confess: 'It’s just chalk. It doesn’t hurt anybody. … I know it does.', move: ['raid'], chase: ['road', 'foot'], leads: ['chemist', 'warehouse'], home: [4] },
  { id: 'landpapers', titles: ['The forged land papers', 'Whose land is it?'], brief: '{victim}’s family land near {scene} has suddenly been “sold” by someone they’ve never met. Find who forged the papers.', scene: 'office', victim: 'farmer', items: ['the land papers'],
    sceneClues: [{ kind: 'signature', text: 'The signature on the sale deed shakes, as if traced.', tool: 'forensic' }, { kind: 'stamp', text: 'The registrar’s stamp is from an office that shut two years ago.' }, { kind: 'file', text: 'A file note: “Original papers taken for photocopy” and a clerk’s initials.' }],
    leadClues: [{ kind: 'stampmaker', text: 'A rubber-stamp maker at {lead} remembers making that stamp for {culprit}.' }, { kind: 'bank', text: 'A bank slip at {lead}: ₹{n} lakh paid to a middleman.' }],
    proof: ['The original papers and blank stamp paper at {cplace}.'], motives: ['a builder’s money'], confess: 'The builder pays well. Who checks papers anyway?', move: ['stakeout', 'raid'], chase: ['road'], leads: ['office', 'bank', 'shop'], home: [5] },
  { id: 'sand', titles: ['The night sand trucks', 'Trucks without number plates'], brief: 'Trucks are digging sand from the creek at night, and the banks are falling in. {victim} who spoke up was threatened. Find who runs them.', scene: 'creek', victim: 'fisherman', items: ['sand'],
    sceneClues: [{ kind: 'tyre', text: 'Heavy truck tyre marks down to the water.', tool: 'forensic' }, { kind: 'slip', text: 'A loading slip with a site’s name on it.' }, { kind: 'rope', text: 'A cut boundary rope with the forest department tag.' }],
    leadClues: [{ kind: 'yard', text: 'Wet creek sand piled at {lead}, with shells still in it.' }, { kind: 'logbook', text: 'A driver’s logbook at {lead}: night trips signed by {culprit}.' }],
    proof: ['The trucks and the payment ledger at {cplace}.'], motives: ['building boom money'], confess: 'Sand is gold now. Everyone takes it.', move: ['stakeout', 'chase'], chase: ['road', 'boat'], leads: ['yard', 'site'], home: [6] },
  { id: 'bribe', titles: ['The bribe at the counter', 'Pay to get your file moved'], brief: '{victim} has been asked for money just to get a certificate at {scene}. Catch the bribe-taker, cleanly.', scene: 'office', victim: 'shopkeeper', items: ['marked notes'],
    sceneClues: [{ kind: 'audio', text: 'A phone recording: “₹{n},000 and your file moves today.”', tool: 'cyber' }, { kind: 'file', text: 'Files that pay move fast; the others sit for months.' }, { kind: 'note', text: 'A sticky note with a phone number on the desk.' }],
    leadClues: [{ kind: 'upi', text: 'UPI payments at {lead} into an account in {culprit}’s cousin’s name.' }, { kind: 'diary', text: 'A diary at {lead} with names, amounts and dates.' }],
    proof: ['Marked notes and the diary of payments at {cplace}.'], motives: ['greed', 'habit'], confess: 'Everyone does it here. I just did it more.', move: ['stakeout'], chase: ['foot'], leads: ['office', 'tea', 'bank'], home: [2, 5] },
  { id: 'hafta', titles: ['Protection money in {scene}', 'Pay or else'], brief: 'Men are making shopkeepers in {scene} pay “hafta” every week. {victim} refused and his shop was smashed. Find who sends them.', scene: 'market', victim: 'stall owner', items: ['protection money'],
    sceneClues: [{ kind: 'glass', text: 'Smashed glass, but nothing taken: a warning.' }, { kind: 'notebook', text: 'A shopkeeper’s notebook: “₹{n}00 every Monday”.' }, { kind: 'cloth', text: 'A torn scrap of a {colour} shirt on the shutter.', blood: true }],
    leadClues: [{ kind: 'collection', text: 'A collection list at {lead}, shop by shop, in {culprit}’s writing.' }, { kind: 'phone', text: 'A phone at {lead} with calls to every shop on the list.', tool: 'cyber' }],
    proof: ['Cash bundles and the collection book at {cplace}.'], motives: ['power', 'money'], confess: 'They pay because they’re scared. That’s how it works here.', move: ['raid', 'chase'], chase: ['foot'], leads: ['tea', 'chawl', 'garage'], home: [1] },
  { id: 'missing', titles: ['Where is {victim}?', 'Missing since Monday'], brief: '{victim} hasn’t come home since Monday. The family is frantic. Find them, safe.', scene: 'home', victim: 'college student', items: ['the missing person'],
    sceneClues: [{ kind: 'diary', text: 'A diary entry: “Job offer! Meeting the agent near the station.”' }, { kind: 'phone', text: 'The last message came from near {lead}.', tool: 'cyber' }, { kind: 'bag', text: 'The bag they packed is gone, but not their ID card.' }],
    leadClues: [{ kind: 'ticket', text: 'A ticket stub at {lead}: two passengers, one ticket bought by {culprit}.' }, { kind: 'poster', text: 'A “jobs abroad” poster at {lead} with {culprit}’s number.' }],
    proof: ['{victim}, safe but frightened, locked in a room at {cplace}.'], motives: ['a fake jobs racket'], confess: 'I said there was a job. There was no job.', move: ['rescue'], chase: ['foot'], leads: ['station', 'hotel', 'office'], home: [9, 4] },
  { id: 'missingchild', titles: ['The lost child of {scene}', 'Find Chotu'], brief: 'A child went missing from {scene}. Every minute counts. Find them, safe.', scene: 'park', victim: 'child', items: ['the child'], helpline: 'childline',
    sceneClues: [{ kind: 'shoe', text: 'A small sandal near the gate.' }, { kind: 'cctv', text: 'A camera shows the child walking off with a woman in a {colour} sari, holding an ice-cream.' }, { kind: 'wrapper', text: 'An ice-cream wrapper from a cart that parks near {lead}.' }],
    leadClues: [{ kind: 'cart', text: 'The ice-cream seller at {lead} remembers the woman: she asked about the trains.' }, { kind: 'register', text: 'A lodge register at {lead}: a woman and a child, signed in by {culprit}.' }],
    proof: ['The child, safe and asleep, with Meena looking after them, at {cplace}.'], motives: ['a begging racket'], confess: 'I wasn’t going to hurt him. They pay for children who beg.', move: ['rescue'], chase: ['foot'], leads: ['station', 'hotel', 'market'], home: [9] },
  { id: 'murder', titles: ['The body in Room {n}', 'A death in the chawl'], brief: 'A man was found dead in Room {n} of {scene}. The body has been covered and taken away. Work out what happened, from the clues.', scene: 'chawl', victim: 'neighbour', items: ['the truth'],
    sceneClues: [{ kind: 'cup', text: 'Two tea cups on the table: he had a visitor.' }, { kind: 'stain', text: 'A dried stain on the floor near the door.', blood: true, tool: 'forensic' }, { kind: 'watch', text: 'His broken watch stopped at {time}.' }, { kind: 'letter', text: 'An angry letter about money he was owed.' }],
    leadClues: [{ kind: 'loan', text: 'A loan book at {lead}: {culprit} owed him a large sum.' }, { kind: 'shirt', text: 'A washed shirt drying at {lead}, still with a faint stain.', blood: true, tool: 'forensic' }],
    proof: ['The missing promissory note and a torn {colour} sleeve at {cplace}.'], motives: ['money owed', 'a quarrel that went too far'], confess: 'We argued. He fell. I panicked and ran.', move: ['stakeout', 'chase'], chase: ['foot'], leads: ['chawl', 'tea', 'shop'], home: [1, 5, 9] },
  { id: 'hitrun', titles: ['The hit-and-run on {scene}', 'Who didn’t stop?'], brief: 'A car hit {victim} near {scene} and drove off. He’s in hospital and will recover. Find the driver.', scene: 'market', victim: 'cyclist', items: ['the car'],
    sceneClues: [{ kind: 'paint', text: 'Flakes of {colour} paint on the cycle.', tool: 'forensic' }, { kind: 'glass', text: 'A broken headlight cover with a part number.' }, { kind: 'skid', text: 'No skid marks: the driver never braked.' }],
    leadClues: [{ kind: 'garage', text: 'A job card at {lead}: a {colour} car with a new headlight, paid in cash.' }, { kind: 'cctv', text: 'A camera at {lead} shows the car speeding past, a dented bumper.' }],
    proof: ['The {colour} car with a dented bonnet at {cplace}.'], motives: ['drunk and scared'], confess: 'I was scared. I should have stopped.', move: ['chase'], chase: ['road'], leads: ['garage', 'yard'], home: [3, 4] },
  { id: 'skimming', titles: ['The ATM that eats cards', 'Copied cards'], brief: 'People who used the ATM near {scene} are losing money. {victim} lost ₹{n},000. Find the skimmers.', scene: 'bank', victim: 'student', items: ['bank cards'], helpline: 'cyber',
    sceneClues: [{ kind: 'skimmer', text: 'A loose plastic cover over the card slot.', tool: 'forensic' }, { kind: 'camera', text: 'A pinhole camera stuck above the keypad.', tool: 'cyber' }, { kind: 'cctv', text: 'A man in a {colour} cap visits the ATM every evening but never takes money.' }],
    leadClues: [{ kind: 'cards', text: 'Blank cards and a card writer at {lead}.', tool: 'cyber' }, { kind: 'rent', text: 'A rent receipt for {lead} in {culprit}’s name.' }],
    proof: ['Copied cards and a list of PINs at {cplace}.'], motives: ['an online fraud gang'], confess: 'One small device and the money comes to you.', move: ['stakeout', 'raid'], chase: ['foot'], leads: ['shop', 'hotel', 'office'], home: [2] },
  { id: 'jobscam', titles: ['The jobs abroad scam', 'Visa in two weeks'], brief: 'An agency near {scene} took money from {victim} and others for jobs abroad, then vanished. Find the agent.', scene: 'office', victim: 'young electrician', items: ['the fees'],
    sceneClues: [{ kind: 'visa', text: 'The “visa” is a printout with a spelling mistake in the country’s name.', tool: 'forensic' }, { kind: 'receipt', text: 'Receipts for ₹{n},000 each, signed with a squiggle.' }, { kind: 'flyer', text: 'A flyer: “Dubai jobs, no experience needed”, with a phone number.' }],
    leadClues: [{ kind: 'office', text: 'The new office at {lead}, same furniture, new name, rented by {culprit}.' }, { kind: 'phone', text: 'The same phone number answering ads from {lead}.', tool: 'cyber' }],
    proof: ['Passports of twenty job-seekers and cash at {cplace}.'], motives: ['greed'], confess: 'They wanted a dream. I sold them one.', move: ['raid'], chase: ['foot', 'road'], leads: ['office', 'hotel'], home: [7, 9] },
  { id: 'notes', titles: ['The fake ₹500 notes', 'Paid in bad money'], brief: 'Shopkeepers around {scene} keep getting fake ₹500 notes. {victim} took three in one day. Find where they come from.', scene: 'shop', victim: 'grocer', items: ['fake notes'],
    sceneClues: [{ kind: 'note', text: 'The note feels like paper, and the thread doesn’t shine.', tool: 'forensic' }, { kind: 'cctv', text: 'The shop camera: a buyer in a {colour} shirt pays with a crisp ₹500 for a small item.' }, { kind: 'serial', text: 'All the fake notes share the same serial number.' }],
    leadClues: [{ kind: 'ink', text: 'Green ink stains on a sink at {lead}.' }, { kind: 'paper', text: 'A paper order at {lead}: special paper, delivered to {culprit}.' }],
    proof: ['A printer, plates and bundles of fake notes at {cplace}.'], motives: ['greed'], confess: 'It’s just paper. Until someone checks it.', move: ['raid', 'stakeout'], chase: ['foot'], leads: ['shop', 'warehouse'], home: [7, 8] },
  { id: 'arson', titles: ['The godown fire', 'Fire for the insurance'], brief: 'A godown near {scene} burned last night. Nobody was hurt. {victim} says it was no accident.', scene: 'warehouse', victim: 'night watchman', items: ['the godown'],
    sceneClues: [{ kind: 'can', text: 'A kerosene can behind the wall.', tool: 'forensic' }, { kind: 'stock', text: 'The stock list says full, but the ash says almost empty.' }, { kind: 'lock', text: 'The fire exit was locked from outside.' }],
    leadClues: [{ kind: 'insurance', text: 'An insurance claim at {lead}, made up three days before the fire.' }, { kind: 'stock', text: 'The “burnt” stock, sitting safely at {lead}.' }],
    proof: ['The stock and the insurance file at {cplace}.'], motives: ['an insurance claim'], confess: 'The business was failing. The fire would fix it.', move: ['stakeout', 'raid'], chase: ['road'], leads: ['office', 'warehouse', 'yard'], home: [5, 8] },
  { id: 'cargo', titles: ['The missing container', 'Light on paper, heavy at sea'], brief: 'A container at {scene} came off the ship lighter than it went on. {victim} wants to know where the goods went.', scene: 'dock', victim: 'shipping clerk', items: ['the cargo'],
    sceneClues: [{ kind: 'seal', text: 'The container seal is new, but its number is old.', tool: 'forensic' }, { kind: 'weight', text: 'The weighbridge slip shows two tonnes missing.' }, { kind: 'rope', text: 'Fresh rope marks on the side of the container.' }],
    leadClues: [{ kind: 'boat', text: 'A fishing boat at {lead} riding low, with no fish.' }, { kind: 'log', text: 'The gate log at {lead}: a truck let in at 3 AM by {culprit}.' }],
    proof: ['The missing goods in sacks at {cplace}.'], motives: ['a smuggling ring'], confess: 'A little from each container. Nobody notices a little.', move: ['chase', 'raid'], chase: ['boat', 'road'], leads: ['creek', 'warehouse', 'dock'], home: [8, 6] },
  { id: 'piracy', titles: ['The leaked film', 'Released before the release'], brief: 'A new film leaked online a week before release. {victim} at {scene} wants the leak found.', scene: 'studio', victim: 'producer', items: ['the film'], helpline: 'cyber',
    sceneClues: [{ kind: 'drive', text: 'The editing room’s drive was copied at night.', tool: 'cyber' }, { kind: 'pass', text: 'An entry pass used at 1 AM.' }, { kind: 'watermark', text: 'The leaked copy has a faint watermark from one editing machine.', tool: 'cyber' }],
    leadClues: [{ kind: 'upload', text: 'Upload records at {lead}, the café near the studio.', tool: 'cyber' }, { kind: 'payment', text: 'A payment from a piracy site to {culprit}’s account.' }],
    proof: ['The copied drive and the site’s payment slips at {cplace}.'], motives: ['money from a piracy site'], confess: 'One drive, and they paid me a year’s salary.', move: ['stakeout'], chase: ['foot', 'road'], leads: ['tea', 'studio', 'office'], home: [7] },
  { id: 'tickets', titles: ['The ticket touts of {scene}', 'Tickets for three times the price'], brief: 'Every train ticket at {scene} is “sold out”, but touts outside sell them at three times the price. {victim} wants it stopped.', scene: 'station', victim: 'railway clerk', items: ['tickets'],
    sceneClues: [{ kind: 'booking', text: 'Hundreds of tickets booked in seconds from the same few IDs.', tool: 'cyber' }, { kind: 'cctv', text: 'The same man in a {colour} jacket at the window every morning.' }, { kind: 'ids', text: 'Photocopies of other people’s ID cards in a bin.' }],
    leadClues: [{ kind: 'software', text: 'Booking software at {lead} that fills forms faster than any person.', tool: 'cyber' }, { kind: 'cash', text: 'A cash book at {lead}: tickets sold, profits shared with {culprit}.' }],
    proof: ['Hundreds of tickets and stolen ID copies at {cplace}.'], motives: ['easy profit'], confess: 'People need to travel. I just charge more.', move: ['stakeout', 'raid'], chase: ['foot'], leads: ['shop', 'hotel', 'office'], home: [9] },
  { id: 'marriage', titles: ['The marriage bureau fraud', 'A match too good to be true'], brief: '{victim} paid a marriage bureau near {scene} for a “match” who took ₹{n},000 for a wedding and disappeared.', scene: 'office', victim: 'schoolteacher', items: ['the wedding money'], helpline: 'cyber',
    sceneClues: [{ kind: 'profile', text: 'The match’s photos belong to a model from another city.', tool: 'cyber' }, { kind: 'chat', text: 'Messages always ask for money, always urgent.', tool: 'cyber' }, { kind: 'receipt', text: 'The bureau’s receipt has no registration number.' }],
    leadClues: [{ kind: 'sim', text: 'The “match’s” number was bought at {lead} by {culprit}.' }, { kind: 'accounts', text: 'Bank accounts at {lead} opened with fake names, all controlled by one person.' }],
    proof: ['Twenty fake profiles and the bank books at {cplace}.'], motives: ['greed'], confess: 'Lonely people pay. It’s that simple.', move: ['raid'], chase: ['foot'], leads: ['shop', 'office', 'bank'], home: [2, 7] },
];

/** Roles a suspect can have, and where they're found. 60 roles × 5 ways of lying = 300 suspect types. */
export const ROLES: [string, PlaceKind][] = [
  ['shop helper', 'chawl'], ['delivery boy', 'chawl'], ['watchman', 'chawl'], ['mechanic', 'garage'], ['tea seller', 'tea'], ['cousin who owes money', 'home'], ['former employee', 'chawl'],
  ['neighbour', 'home'], ['rickshaw driver', 'yard'], ['taxi driver', 'yard'], ['electrician', 'shop'], ['plumber', 'chawl'], ['tailor', 'shop'], ['money lender', 'office'], ['clerk', 'office'],
  ['accountant', 'office'], ['peon', 'office'], ['security guard', 'warehouse'], ['godown keeper', 'warehouse'], ['truck driver', 'yard'], ['bus conductor', 'yard'], ['coolie', 'station'],
  ['ticket checker', 'station'], ['hotel manager', 'hotel'], ['lodge boy', 'hotel'], ['cook', 'hotel'], ['compounder', 'clinic'], ['ward boy', 'clinic'], ['chemist', 'chemist'], ['medical rep', 'office'],
  ['builder’s agent', 'site'], ['site supervisor', 'site'], ['mason', 'site'], ['land broker', 'office'], ['fisherman', 'creek'], ['boat owner', 'creek'], ['dock worker', 'dock'], ['crane operator', 'dock'],
  ['customs agent', 'dock'], ['film extra', 'studio'], ['light boy', 'studio'], ['editor', 'studio'], ['casting agent', 'studio'], ['gym owner', 'shop'], ['cable TV man', 'shop'], ['mobile repairer', 'shop'],
  ['jeweller', 'shop'], ['pawn broker', 'shop'], ['vegetable seller', 'market'], ['fish seller', 'market'], ['flower seller', 'market'], ['union leader', 'office'], ['tuition teacher', 'school'],
  ['college student', 'school'], ['bank peon', 'bank'], ['ATM guard', 'bank'], ['cyber café owner', 'shop'], ['travel agent', 'office'], ['scrap dealer', 'yard'], ['sweeper', 'chawl'],
];
export type LieStyle = 'denies' | 'blames' | 'alibi' | 'angry' | 'helpful';
export const LIES: Record<LieStyle, { manner: 'calm' | 'nervous' | 'angry'; story: string[] }> = {
  denies: { manner: 'calm', story: ['I don’t know anything about this. I was busy with my own work.', 'Me? I didn’t even know {victim}.'] },
  blames: { manner: 'nervous', story: ['Ask {other}. {other} was always hanging around there.', 'It wasn’t me. Ask around about {other}.'] },
  alibi: { manner: 'calm', story: ['I was somewhere else the whole night. You can check.', 'I have proof of where I was. Go and look.'] },
  angry: { manner: 'angry', story: ['Every time something happens, you people come to me!', 'I’ve done nothing. Stop wasting my time.'] },
  helpful: { manner: 'nervous', story: ['Anything you need, officer. I want this solved too.', 'I’ll help however I can. Terrible thing.'] },
};

/** Proof that clears an innocent suspect, found where they live or work. */
export const ALIBIS: { kind: string; text: string }[] = [
  { kind: 'register', text: 'The watchman’s book: {name} came in at 10 PM and didn’t go out until morning.' },
  { kind: 'ticket', text: '{name}’s train ticket: they were on the 11:40 to Pune that night.' },
  { kind: 'shift', text: 'The night shift log: {name} was on duty, signed every hour.' },
  { kind: 'hospital', text: 'A hospital slip: {name} was with their mother in casualty all night.' },
  { kind: 'photos', text: 'Wedding photos with a date and time: {name} was dancing at a sangeet.' },
  { kind: 'cctv', text: 'A camera far away shows {name} at the time it happened.' },
  { kind: 'receipt', text: 'A dhaba bill on the highway, 200 km away, with {name}’s name on it.' },
  { kind: 'gym', text: 'The gym’s entry log: {name} was training until late.' },
  { kind: 'call', text: 'A long video call with family abroad, three hours, from {name}’s phone.' },
  { kind: 'bus', text: 'A bus pass punched in another town: {name} wasn’t even in the city.' },
];

/** Questions to ask a suspect; the culprit's last one hints at the proof. */
export const SQ = [
  ['Where were you at {time}?', 'At home. Where else?'],
  ['How do you know {victim}?', 'Everyone around here knows everyone.'],
  ['Have you been to {scene} lately?', 'Maybe once or twice. Why?'],
  ['Who else might have done this?', 'How would I know? Ask {other}.'],
];

/** Twists: four kinds, ten lines each (40). */
export const TWISTS: { kind: 'herring' | 'accomplice' | 'changed' | 'falsealibi'; line: string }[] = [
  ...['A clue points at {other}, but it was put there on purpose.', 'Someone dropped {other}’s ID card at the scene. Too neat.', '{other}’s handkerchief is at the scene, but it was stolen last week.', 'A threatening note signed “{other}” — in someone else’s hand.', 'An anonymous tip names {other}. The tip came from the culprit’s phone.', 'A shoe print matches {other}’s shoes, but they’re a common size and make.', 'A witness swears they saw {other}. They saw someone in {other}’s jacket.', '{other}’s bike was near the scene, borrowed without asking.', 'A receipt with {other}’s name was planted in the bin.', 'Someone told the neighbours {other} did it before you even arrived.']
    .map((line) => ({ kind: 'herring' as const, line })),
  ...['There were two of them. The second one is waiting at the hideout.', 'A friend of the culprit keeps watch outside.', 'The culprit had help: a lookout with a phone.', 'Someone tipped the culprit off. They have backup now.', 'The culprit’s brother doesn’t want them taken in.', 'A hired man guards the door.', 'The culprit isn’t alone. Two friends are with them.', 'A gang member was sent to make sure nobody talks.', 'Someone at the hideout was paid to stop the police.', 'The culprit called for help when they saw you coming.']
    .map((line) => ({ kind: 'accomplice' as const, line })),
  ...['A witness changes their story the second time you ask.', 'The witness was scared before. Now they tell the truth.', 'A witness admits they were paid to keep quiet.', 'The witness remembers something new: the time was wrong.', 'A witness takes back what they said yesterday.', 'The witness was protecting someone. Not any more.', 'A witness’s story doesn’t match the CCTV. Asked again, they explain.', 'A witness had been threatened. With Meena there, they speak.', 'The witness mixed up two days. Now they’re sure.', 'A second look at the witness’s statement changes everything.']
    .map((line) => ({ kind: 'changed' as const, line })),
  ...['The culprit’s alibi looks perfect. Too perfect.', 'The culprit’s friend swears they were together. The friend is lying.', 'The culprit shows a ticket. The ticket was never used.', 'The culprit’s “night shift” log was filled in the next morning.', 'The culprit’s photo alibi has the wrong date on the clock behind them.', 'The culprit says they were at a wedding. The wedding was the night before.', 'The culprit’s phone was at home. The culprit wasn’t.', 'The culprit’s receipt is real, but from another day.', 'The culprit’s cousin gives them an alibi, then can’t say what they ate.', 'The culprit’s alibi was set up in advance.']
    .map((line) => ({ kind: 'falsealibi' as const, line })),
];

/** Defence lawyer lines, matched to evidence by position (opening, link, sighting, proof). */
export const DEFENCE = [
  ['Defence: “Nothing at the scene points to my client. What does?”', 'Defence: “Anyone could have been there. Show me something specific.”'],
  ['Defence: “How do you link my client to this place at all?”', 'Defence: “That’s guesswork. What connects my client?”'],
  ['Defence: “Nobody saw my client. Or did they?”', 'Defence: “Where is your proof of where my client went?”'],
  ['Defence: “You have no real proof. Do you?”', 'Defence: “Without proof, this case falls apart.”'],
];
