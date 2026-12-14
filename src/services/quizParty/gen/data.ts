// COPY of the phone app's src/lib/quiz/gen/data.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Quiz Battle rooms.
/**
 * Checked fact lists the auto-made quiz questions are built from.
 * Only clear-cut facts (no countries with disputed or split capitals,
 * no shared currency names in "which country uses…" questions).
 */

/** country, capital, continent, fame (1 = everyone knows, 2 = known, 3 = hard) */
export const COUNTRIES: [string, string, string, number][] = [
  ['India', 'New Delhi', 'Asia', 1], ['Japan', 'Tokyo', 'Asia', 1], ['China', 'Beijing', 'Asia', 1], ['Nepal', 'Kathmandu', 'Asia', 1],
  ['Bangladesh', 'Dhaka', 'Asia', 1], ['Pakistan', 'Islamabad', 'Asia', 1], ['Bhutan', 'Thimphu', 'Asia', 2], ['Afghanistan', 'Kabul', 'Asia', 1],
  ['Maldives', 'Malé', 'Asia', 2], ['Myanmar', 'Naypyidaw', 'Asia', 3], ['Thailand', 'Bangkok', 'Asia', 1], ['Vietnam', 'Hanoi', 'Asia', 2],
  ['Indonesia', 'Jakarta', 'Asia', 2], ['Philippines', 'Manila', 'Asia', 2], ['South Korea', 'Seoul', 'Asia', 1], ['North Korea', 'Pyongyang', 'Asia', 2],
  ['Singapore', 'Singapore', 'Asia', 1], ['Cambodia', 'Phnom Penh', 'Asia', 2], ['Laos', 'Vientiane', 'Asia', 3], ['Mongolia', 'Ulaanbaatar', 'Asia', 3],
  ['Iran', 'Tehran', 'Asia', 2], ['Iraq', 'Baghdad', 'Asia', 2], ['Saudi Arabia', 'Riyadh', 'Asia', 2], ['United Arab Emirates', 'Abu Dhabi', 'Asia', 2],
  ['Qatar', 'Doha', 'Asia', 2], ['Kuwait', 'Kuwait City', 'Asia', 2], ['Oman', 'Muscat', 'Asia', 2], ['Bahrain', 'Manama', 'Asia', 3],
  ['Jordan', 'Amman', 'Asia', 3], ['Syria', 'Damascus', 'Asia', 2], ['Lebanon', 'Beirut', 'Asia', 2], ['Yemen', "Sana'a", 'Asia', 3],
  ['Uzbekistan', 'Tashkent', 'Asia', 2], ['Tajikistan', 'Dushanbe', 'Asia', 3], ['Kyrgyzstan', 'Bishkek', 'Asia', 3], ['Turkmenistan', 'Ashgabat', 'Asia', 3],
  ['Armenia', 'Yerevan', 'Asia', 3], ['Azerbaijan', 'Baku', 'Asia', 3], ['Malaysia', 'Kuala Lumpur', 'Asia', 2], ['Brunei', 'Bandar Seri Begawan', 'Asia', 3],
  ['United Kingdom', 'London', 'Europe', 1], ['France', 'Paris', 'Europe', 1], ['Germany', 'Berlin', 'Europe', 1], ['Italy', 'Rome', 'Europe', 1],
  ['Spain', 'Madrid', 'Europe', 1], ['Portugal', 'Lisbon', 'Europe', 2], ['Ireland', 'Dublin', 'Europe', 2], ['Belgium', 'Brussels', 'Europe', 2],
  ['Austria', 'Vienna', 'Europe', 2], ['Switzerland', 'Bern', 'Europe', 2], ['Greece', 'Athens', 'Europe', 1], ['Poland', 'Warsaw', 'Europe', 2],
  ['Czech Republic', 'Prague', 'Europe', 2], ['Hungary', 'Budapest', 'Europe', 2], ['Romania', 'Bucharest', 'Europe', 2], ['Bulgaria', 'Sofia', 'Europe', 3],
  ['Serbia', 'Belgrade', 'Europe', 3], ['Croatia', 'Zagreb', 'Europe', 3], ['Ukraine', 'Kyiv', 'Europe', 2], ['Belarus', 'Minsk', 'Europe', 3],
  ['Norway', 'Oslo', 'Europe', 2], ['Sweden', 'Stockholm', 'Europe', 2], ['Finland', 'Helsinki', 'Europe', 2], ['Denmark', 'Copenhagen', 'Europe', 2],
  ['Iceland', 'Reykjavík', 'Europe', 3], ['Estonia', 'Tallinn', 'Europe', 3], ['Latvia', 'Riga', 'Europe', 3], ['Lithuania', 'Vilnius', 'Europe', 3],
  ['Slovakia', 'Bratislava', 'Europe', 3], ['Slovenia', 'Ljubljana', 'Europe', 3], ['Albania', 'Tirana', 'Europe', 3], ['Luxembourg', 'Luxembourg', 'Europe', 3],
  ['Monaco', 'Monaco', 'Europe', 3], ['Malta', 'Valletta', 'Europe', 3], ['Netherlands', 'Amsterdam', 'Europe', 2],
  ['United States', 'Washington, D.C.', 'North America', 1], ['Canada', 'Ottawa', 'North America', 1], ['Mexico', 'Mexico City', 'North America', 1],
  ['Cuba', 'Havana', 'North America', 2], ['Jamaica', 'Kingston', 'North America', 2], ['Panama', 'Panama City', 'North America', 3],
  ['Costa Rica', 'San José', 'North America', 3], ['Guatemala', 'Guatemala City', 'North America', 3], ['Haiti', 'Port-au-Prince', 'North America', 3],
  ['Honduras', 'Tegucigalpa', 'North America', 3], ['Nicaragua', 'Managua', 'North America', 3], ['Dominican Republic', 'Santo Domingo', 'North America', 3],
  ['Brazil', 'Brasília', 'South America', 1], ['Argentina', 'Buenos Aires', 'South America', 1], ['Chile', 'Santiago', 'South America', 2],
  ['Peru', 'Lima', 'South America', 2], ['Colombia', 'Bogotá', 'South America', 2], ['Venezuela', 'Caracas', 'South America', 2],
  ['Ecuador', 'Quito', 'South America', 3], ['Uruguay', 'Montevideo', 'South America', 3], ['Paraguay', 'Asunción', 'South America', 3],
  ['Guyana', 'Georgetown', 'South America', 3], ['Suriname', 'Paramaribo', 'South America', 3],
  ['Egypt', 'Cairo', 'Africa', 1], ['Kenya', 'Nairobi', 'Africa', 2], ['Nigeria', 'Abuja', 'Africa', 2], ['Ethiopia', 'Addis Ababa', 'Africa', 2],
  ['Ghana', 'Accra', 'Africa', 2], ['Morocco', 'Rabat', 'Africa', 2], ['Algeria', 'Algiers', 'Africa', 2], ['Tunisia', 'Tunis', 'Africa', 3],
  ['Libya', 'Tripoli', 'Africa', 3], ['Sudan', 'Khartoum', 'Africa', 3], ['Uganda', 'Kampala', 'Africa', 3], ['Rwanda', 'Kigali', 'Africa', 3],
  ['Zimbabwe', 'Harare', 'Africa', 2], ['Zambia', 'Lusaka', 'Africa', 3], ['Senegal', 'Dakar', 'Africa', 3], ['Angola', 'Luanda', 'Africa', 3],
  ['Mozambique', 'Maputo', 'Africa', 3], ['Madagascar', 'Antananarivo', 'Africa', 3], ['Namibia', 'Windhoek', 'Africa', 3], ['Botswana', 'Gaborone', 'Africa', 3],
  ['Somalia', 'Mogadishu', 'Africa', 3], ['Mali', 'Bamako', 'Africa', 3], ['Cameroon', 'Yaoundé', 'Africa', 3], ['Mauritius', 'Port Louis', 'Africa', 2],
  ['Seychelles', 'Victoria', 'Africa', 3], ['Malawi', 'Lilongwe', 'Africa', 3], ['DR Congo', 'Kinshasa', 'Africa', 3],
  ['Australia', 'Canberra', 'Oceania', 1], ['New Zealand', 'Wellington', 'Oceania', 2], ['Fiji', 'Suva', 'Oceania', 3], ['Papua New Guinea', 'Port Moresby', 'Oceania', 3],
];

/** country → currency (for "what is the currency of…"); u = the name is used by this country only */
export const CURRENCIES: [string, string, boolean][] = [
  ['India', 'Indian rupee', true], ['Japan', 'Yen', true], ['China', 'Renminbi (yuan)', true], ['United Kingdom', 'Pound sterling', true],
  ['United States', 'US dollar', true], ['Bangladesh', 'Taka', true], ['Thailand', 'Baht', true], ['South Korea', 'Won', false],
  ['Malaysia', 'Ringgit', true], ['Indonesia', 'Rupiah', true], ['Vietnam', 'Dong', true], ['Bhutan', 'Ngultrum', true],
  ['Myanmar', 'Kyat', true], ['Nepal', 'Nepalese rupee', true], ['Pakistan', 'Pakistani rupee', true], ['Sri Lanka', 'Sri Lankan rupee', true],
  ['Maldives', 'Rufiyaa', true], ['Afghanistan', 'Afghani', true], ['Saudi Arabia', 'Saudi riyal', true], ['United Arab Emirates', 'UAE dirham', true],
  ['Kuwait', 'Kuwaiti dinar', true], ['Russia', 'Russian ruble', true], ['Brazil', 'Real', true], ['South Africa', 'Rand', true],
  ['Nigeria', 'Naira', true], ['Ghana', 'Cedi', true], ['Ethiopia', 'Birr', true], ['Kenya', 'Kenyan shilling', true],
  ['Egypt', 'Egyptian pound', true], ['Turkey', 'Turkish lira', true], ['Poland', 'Złoty', true], ['Hungary', 'Forint', true],
  ['Ukraine', 'Hryvnia', true], ['Switzerland', 'Swiss franc', true], ['Sweden', 'Swedish krona', true], ['Norway', 'Norwegian krone', true],
  ['Denmark', 'Danish krone', true], ['Czech Republic', 'Czech koruna', true], ['Israel', 'New shekel', true], ['Iran', 'Iranian rial', true],
  ['Peru', 'Sol', true], ['Mexico', 'Mexican peso', true], ['Argentina', 'Argentine peso', true], ['Canada', 'Canadian dollar', true],
  ['Australia', 'Australian dollar', true], ['New Zealand', 'New Zealand dollar', true], ['Singapore', 'Singapore dollar', true],
  ['Philippines', 'Philippine peso', true], ['Kazakhstan', 'Tenge', true], ['Georgia', 'Lari', true], ['Armenia', 'Dram', true],
  ['Costa Rica', 'Colón', true], ['Venezuela', 'Bolívar', true], ['Germany', 'Euro', false], ['France', 'Euro', false], ['Italy', 'Euro', false],
  ['Spain', 'Euro', false], ['Mongolia', 'Tögrög', true], ['Cambodia', 'Riel', true], ['Laos', 'Kip', true],
];

/** Indian state / UT → capital (states with split or disputed capitals are left out) */
export const STATES: [string, string][] = [
  ['Arunachal Pradesh', 'Itanagar'], ['Assam', 'Dispur'], ['Bihar', 'Patna'], ['Chhattisgarh', 'Raipur'], ['Goa', 'Panaji'],
  ['Gujarat', 'Gandhinagar'], ['Haryana', 'Chandigarh'], ['Himachal Pradesh', 'Shimla'], ['Jharkhand', 'Ranchi'], ['Karnataka', 'Bengaluru'],
  ['Kerala', 'Thiruvananthapuram'], ['Madhya Pradesh', 'Bhopal'], ['Maharashtra', 'Mumbai'], ['Manipur', 'Imphal'], ['Meghalaya', 'Shillong'],
  ['Mizoram', 'Aizawl'], ['Nagaland', 'Kohima'], ['Odisha', 'Bhubaneswar'], ['Rajasthan', 'Jaipur'], ['Sikkim', 'Gangtok'],
  ['Tamil Nadu', 'Chennai'], ['Telangana', 'Hyderabad'], ['Tripura', 'Agartala'], ['Uttar Pradesh', 'Lucknow'], ['Uttarakhand', 'Dehradun'],
  ['West Bengal', 'Kolkata'], ['Ladakh', 'Leh'], ['Puducherry', 'Puducherry'], ['Andaman and Nicobar Islands', 'Sri Vijaya Puram'], ['Lakshadweep', 'Kavaratti'],
  ['Delhi', 'New Delhi'],
];

/** Chemical elements 1–92: [symbol, name] in atomic-number order */
export const ELEMENTS: [string, string][] = [
  ['H', 'Hydrogen'], ['He', 'Helium'], ['Li', 'Lithium'], ['Be', 'Beryllium'], ['B', 'Boron'], ['C', 'Carbon'], ['N', 'Nitrogen'], ['O', 'Oxygen'],
  ['F', 'Fluorine'], ['Ne', 'Neon'], ['Na', 'Sodium'], ['Mg', 'Magnesium'], ['Al', 'Aluminium'], ['Si', 'Silicon'], ['P', 'Phosphorus'], ['S', 'Sulfur'],
  ['Cl', 'Chlorine'], ['Ar', 'Argon'], ['K', 'Potassium'], ['Ca', 'Calcium'], ['Sc', 'Scandium'], ['Ti', 'Titanium'], ['V', 'Vanadium'], ['Cr', 'Chromium'],
  ['Mn', 'Manganese'], ['Fe', 'Iron'], ['Co', 'Cobalt'], ['Ni', 'Nickel'], ['Cu', 'Copper'], ['Zn', 'Zinc'], ['Ga', 'Gallium'], ['Ge', 'Germanium'],
  ['As', 'Arsenic'], ['Se', 'Selenium'], ['Br', 'Bromine'], ['Kr', 'Krypton'], ['Rb', 'Rubidium'], ['Sr', 'Strontium'], ['Y', 'Yttrium'], ['Zr', 'Zirconium'],
  ['Nb', 'Niobium'], ['Mo', 'Molybdenum'], ['Tc', 'Technetium'], ['Ru', 'Ruthenium'], ['Rh', 'Rhodium'], ['Pd', 'Palladium'], ['Ag', 'Silver'], ['Cd', 'Cadmium'],
  ['In', 'Indium'], ['Sn', 'Tin'], ['Sb', 'Antimony'], ['Te', 'Tellurium'], ['I', 'Iodine'], ['Xe', 'Xenon'], ['Cs', 'Caesium'], ['Ba', 'Barium'],
  ['La', 'Lanthanum'], ['Ce', 'Cerium'], ['Pr', 'Praseodymium'], ['Nd', 'Neodymium'], ['Pm', 'Promethium'], ['Sm', 'Samarium'], ['Eu', 'Europium'], ['Gd', 'Gadolinium'],
  ['Tb', 'Terbium'], ['Dy', 'Dysprosium'], ['Ho', 'Holmium'], ['Er', 'Erbium'], ['Tm', 'Thulium'], ['Yb', 'Ytterbium'], ['Lu', 'Lutetium'], ['Hf', 'Hafnium'],
  ['Ta', 'Tantalum'], ['W', 'Tungsten'], ['Re', 'Rhenium'], ['Os', 'Osmium'], ['Ir', 'Iridium'], ['Pt', 'Platinum'], ['Au', 'Gold'], ['Hg', 'Mercury'],
  ['Tl', 'Thallium'], ['Pb', 'Lead'], ['Bi', 'Bismuth'], ['Po', 'Polonium'], ['At', 'Astatine'], ['Rn', 'Radon'], ['Fr', 'Francium'], ['Ra', 'Radium'],
  ['Ac', 'Actinium'], ['Th', 'Thorium'], ['Pa', 'Protactinium'], ['U', 'Uranium'],
];

/** Words people often misspell (none has a second accepted spelling). */
export const SPELL_WORDS = [
  'absence', 'accidentally', 'achieve', 'acquire', 'address', 'advertisement', 'aggressive', 'amateur', 'apparent', 'appearance',
  'argument', 'assassination', 'basically', 'beginning', 'believe', 'bizarre', 'business', 'calendar', 'category', 'cemetery',
  'changeable', 'colleague', 'coming', 'commitment', 'committee', 'completely', 'conscious', 'controversy', 'convenient', 'criticise',
  'curiosity', 'deceive', 'definite', 'desperate', 'difference', 'dilemma', 'disappear', 'disappoint', 'discipline', 'dissatisfied',
  'efficient', 'eighth', 'eligible', 'embarrassment', 'environment', 'equipment', 'exaggerate', 'excellent', 'exercise', 'existence',
  'experience', 'familiar', 'fascinating', 'February', 'fluorescent', 'foreign', 'forty', 'friend', 'fulfil', 'gauge',
  'government', 'grammar', 'grateful', 'guarantee', 'guidance', 'harass', 'height', 'hierarchy', 'humorous', 'hygiene',
  'immediately', 'independent', 'intelligence', 'interrupt', 'irrelevant', 'island', 'jewellery', 'knowledge', 'leisure', 'liaison',
  'library', 'licence', 'lightning', 'maintenance', 'manoeuvre', 'medicine', 'millennium', 'miniature', 'mischievous', 'misspell',
  'necessary', 'neighbour', 'noticeable', 'occasion', 'occasionally', 'occurred', 'omission', 'opportunity', 'parallel', 'parliament',
  'pastime', 'perseverance', 'persistent', 'phenomenon', 'playwright', 'possession', 'potatoes', 'preferred', 'privilege', 'pronunciation',
  'publicly', 'questionnaire', 'receipt', 'receive', 'recommend', 'reference', 'relevant', 'religious', 'restaurant', 'rhyme',
  'ridiculous', 'schedule', 'scissors', 'secretary', 'sentence', 'sergeant', 'siege', 'similar', 'sincerely', 'successful',
  'supersede', 'surprise', 'temperature', 'tendency', 'thorough', 'threshold', 'tomorrow', 'tongue', 'truly', 'twelfth',
  'tyranny', 'unforeseen', 'unnecessary', 'until', 'vacuum', 'vegetable', 'vehicle', 'Wednesday', 'weird', 'wherever',
];

/** Odd-one-out groups: [name, domain, members]. Items are in one group only. */
export const ODD_GROUPS: [string, string, string[]][] = [
  ['fruits', 'food', ['Apple', 'Banana', 'Mango', 'Grapes', 'Papaya', 'Guava', 'Pineapple', 'Watermelon', 'Pomegranate', 'Lychee', 'Jackfruit', 'Coconut']],
  ['vegetables', 'food', ['Potato', 'Onion', 'Carrot', 'Cabbage', 'Spinach', 'Radish', 'Cauliflower', 'Beetroot', 'Bhindi', 'Peas', 'Brinjal', 'Garlic']],
  ['mammals', 'living', ['Lion', 'Tiger', 'Elephant', 'Horse', 'Cow', 'Dog', 'Cat', 'Monkey', 'Bear', 'Deer', 'Camel', 'Goat']],
  ['birds', 'living', ['Parrot', 'Sparrow', 'Crow', 'Peacock', 'Pigeon', 'Eagle', 'Owl', 'Duck', 'Swan', 'Kingfisher', 'Hen']],
  ['fish', 'living', ['Salmon', 'Tuna', 'Rohu', 'Catla', 'Pomfret', 'Hilsa', 'Sardine', 'Mackerel']],
  ['colours', 'colour', ['Red', 'Blue', 'Green', 'Yellow', 'Purple', 'Pink', 'Black', 'White', 'Brown', 'Grey']],
  ['planets', 'space', ['Mercury', 'Venus', 'Earth', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune']],
  ['instruments', 'object', ['Guitar', 'Violin', 'Flute', 'Tabla', 'Sitar', 'Piano', 'Drum', 'Veena', 'Harmonium', 'Trumpet']],
  ['vehicles', 'object', ['Car', 'Bus', 'Truck', 'Bicycle', 'Scooter', 'Train', 'Auto-rickshaw', 'Motorbike']],
  ['furniture', 'object', ['Chair', 'Table', 'Sofa', 'Bed', 'Cupboard', 'Stool', 'Bench', 'Wardrobe']],
  ['shapes', 'maths', ['Circle', 'Square', 'Triangle', 'Rectangle', 'Pentagon', 'Hexagon', 'Oval', 'Octagon']],
  ['metals', 'science', ['Iron', 'Copper', 'Gold', 'Silver', 'Aluminium', 'Zinc', 'Lead', 'Tin']],
  ['organs', 'body', ['Heart', 'Lungs', 'Liver', 'Kidney', 'Brain', 'Stomach']],
  ['sports', 'sport', ['Cricket', 'Football', 'Hockey', 'Tennis', 'Badminton', 'Kabaddi', 'Basketball', 'Volleyball', 'Golf']],
  ['countries', 'place', ['India', 'Japan', 'France', 'Brazil', 'Canada', 'Egypt', 'Kenya', 'Italy', 'Germany', 'Australia']],
  ['Indian cities', 'place', ['Mumbai', 'Delhi', 'Chennai', 'Kolkata', 'Hyderabad', 'Bengaluru', 'Pune', 'Jaipur', 'Lucknow']],
  ['months', 'time', ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']],
  ['weekdays', 'time', ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']],
  ['clothes', 'wear', ['Shirt', 'Saree', 'Kurta', 'Jeans', 'Sweater', 'Dhoti', 'Jacket', 'Skirt']],
  ['stationery', 'school', ['Pencil', 'Eraser', 'Sharpener', 'Ruler', 'Notebook', 'Crayon', 'Stapler']],
];
