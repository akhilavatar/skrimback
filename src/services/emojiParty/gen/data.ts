// COPY of the phone app's src/lib/emoji/gen/data.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Emoji Guess rooms.
/**
 * Word list the auto-made puzzles are built from.
 * Line: emoji|NAME|PLURAL|group   (PLURAL empty = NAME + S; "-" = has no plural, never counted)
 */
export const THINGS = `
🐶|DOG||animals
🐱|CAT||animals
🐭|MOUSE|MICE|animals
🐰|RABBIT||animals
🦊|FOX|FOXES|animals
🐻|BEAR||animals
🐼|PANDA||animals
🐨|KOALA||animals
🐯|TIGER||animals
🦁|LION||animals
🐮|COW||animals
🐷|PIG||animals
🐸|FROG||animals
🐵|MONKEY||animals
🐔|HEN||birds
🐧|PENGUIN||birds
🐦|BIRD||birds
🐤|CHICK||birds
🦆|DUCK||birds
🦅|EAGLE||birds
🦉|OWL||birds
🦇|BAT||animals
🐺|WOLF|WOLVES|animals
🐗|BOAR||animals
🐴|HORSE||animals
🦄|UNICORN||animals
🐝|BEE||insects
🐛|CATERPILLAR||insects
🦋|BUTTERFLY|BUTTERFLIES|insects
🐌|SNAIL||insects
🐞|LADYBUG||insects
🐜|ANT||insects
🦗|CRICKET||insects
🕷️|SPIDER||insects
🦂|SCORPION||insects
🐢|TURTLE||sea
🐍|SNAKE||animals
🦎|LIZARD||animals
🦖|DINOSAUR||animals
🐙|OCTOPUS|OCTOPUSES|sea
🦑|SQUID||sea
🦐|SHRIMP|-|sea
🦀|CRAB||sea
🐡|PUFFERFISH|-|sea
🐠|FISH|-|sea
🐬|DOLPHIN||sea
🐳|WHALE||sea
🦈|SHARK||sea
🐊|CROCODILE||animals
🦓|ZEBRA||animals
🦍|GORILLA||animals
🐘|ELEPHANT||animals
🦛|HIPPO||animals
🦏|RHINO||animals
🐪|CAMEL||animals
🦒|GIRAFFE||animals
🦘|KANGAROO||animals
🐃|BUFFALO|BUFFALOES|animals
🐐|GOAT||animals
🐑|SHEEP|-|animals
🦌|DEER|-|animals
🐓|ROOSTER||birds
🦃|TURKEY||birds
🦚|PEACOCK||birds
🦜|PARROT||birds
🦢|SWAN||birds
🦩|FLAMINGO||birds
🕊️|DOVE||birds
🐿️|SQUIRREL||animals
🦔|HEDGEHOG||animals
🦥|SLOTH||animals
🦦|OTTER||animals
🦨|SKUNK||animals
🍎|APPLE||fruits
🍐|PEAR||fruits
🍊|ORANGE||fruits
🍋|LEMON||fruits
🍌|BANANA||fruits
🍉|WATERMELON||fruits
🍇|GRAPES|-|fruits
🍓|STRAWBERRY|STRAWBERRIES|fruits
🍈|MELON||fruits
🍒|CHERRY|CHERRIES|fruits
🍑|PEACH|PEACHES|fruits
🥭|MANGO|MANGOES|fruits
🍍|PINEAPPLE||fruits
🥥|COCONUT||fruits
🥝|KIWI||fruits
🍅|TOMATO|TOMATOES|veg
🍆|BRINJAL||veg
🥑|AVOCADO||fruits
🥦|BROCCOLI|-|veg
🥬|CABBAGE||veg
🥒|CUCUMBER||veg
🌶️|CHILLI|CHILLIES|veg
🌽|CORN|-|veg
🥕|CARROT||veg
🧄|GARLIC|-|veg
🧅|ONION||veg
🥔|POTATO|POTATOES|veg
🍠|SWEET POTATO|SWEET POTATOES|veg
🥜|PEANUT||food
🌰|CHESTNUT||food
🍄|MUSHROOM||veg
🍞|BREAD|-|food
🥐|CROISSANT||food
🥖|BAGUETTE||food
🥨|PRETZEL||food
🧀|CHEESE|-|food
🥚|EGG||food
🍳|OMELETTE||food
🥞|PANCAKE||food
🥓|BACON|-|food
🍗|DRUMSTICK||food
🍔|BURGER||food
🍟|FRIES|-|food
🍕|PIZZA||food
🌭|HOT DOG||food
🥪|SANDWICH|SANDWICHES|food
🌮|TACO||food
🌯|WRAP||food
🥗|SALAD||food
🍿|POPCORN|-|food
🧂|SALT|-|food
🍱|BENTO BOX|BENTO BOXES|food
🍙|RICE BALL||food
🍚|RICE|-|food
🍛|CURRY|CURRIES|food
🍜|NOODLES|-|food
🍝|PASTA|-|food
🍣|SUSHI|-|food
🍤|PRAWN||food
🥟|DUMPLING||food
🍦|ICE CREAM||sweets
🍩|DONUT||sweets
🍪|COOKIE||sweets
🎂|CAKE||sweets
🧁|CUPCAKE||sweets
🥧|PIE||sweets
🍫|CHOCOLATE||sweets
🍬|CANDY|CANDIES|sweets
🍭|LOLLIPOP||sweets
🍯|HONEY|-|sweets
🥛|MILK|-|drinks
☕|COFFEE|-|drinks
🍵|TEA|-|drinks
🧃|JUICE BOX|JUICE BOXES|drinks
🥤|SODA||drinks
🧋|BUBBLE TEA|-|drinks
⚽|FOOTBALL||sports
🏀|BASKETBALL||sports
🏈|RUGBY BALL||sports
⚾|BASEBALL||sports
🎾|TENNIS BALL||sports
🏐|VOLLEYBALL||sports
🎱|POOL BALL||sports
🏓|PING PONG|-|sports
🏸|BADMINTON|-|sports
🏏|CRICKET BAT||sports
🏑|HOCKEY STICK||sports
🥊|BOXING GLOVE||sports
🛹|SKATEBOARD||sports
⛸️|ICE SKATE||sports
🎯|DARTBOARD||games
🎳|BOWLING|-|games
🎮|GAME CONTROLLER||games
🎲|DICE|-|games
🧩|PUZZLE PIECE||games
🪁|KITE||games
🎈|BALLOON||party
🎁|GIFT||party
🎉|PARTY POPPER||party
🎊|CONFETTI BALL||party
🕯️|CANDLE||home
🪔|DIYA||festival
🎃|PUMPKIN||veg
🎄|CHRISTMAS TREE||festival
🎆|FIREWORKS|-|festival
🧨|FIRECRACKER||festival
🚗|CAR||vehicles
🚕|TAXI||vehicles
🚌|BUS|BUSES|vehicles
🚑|AMBULANCE||vehicles
🚒|FIRE ENGINE||vehicles
🚓|POLICE CAR||vehicles
🚚|TRUCK||vehicles
🚜|TRACTOR||vehicles
🏍️|MOTORBIKE||vehicles
🛵|SCOOTER||vehicles
🚲|BICYCLE||vehicles
🛺|AUTO RICKSHAW||vehicles
🚂|TRAIN||vehicles
🚁|HELICOPTER||vehicles
✈️|AEROPLANE||vehicles
🚀|ROCKET||vehicles
🛸|UFO||space
⛵|SAILBOAT||vehicles
🚤|SPEEDBOAT||vehicles
🚢|SHIP||vehicles
⚓|ANCHOR||sea
🏠|HOUSE||buildings
🏫|SCHOOL||buildings
🏥|HOSPITAL||buildings
🏦|BANK||buildings
🏰|CASTLE||buildings
⛪|CHURCH|CHURCHES|buildings
🕌|MOSQUE||buildings
🛕|TEMPLE||buildings
⛺|TENT||buildings
🗼|TOWER||buildings
🌋|VOLCANO|VOLCANOES|nature
🏔️|MOUNTAIN||nature
🏝️|ISLAND||nature
🌵|CACTUS|CACTI|plants
🌲|PINE TREE||plants
🌴|PALM TREE||plants
🌳|TREE||plants
🌱|SEEDLING||plants
🍀|CLOVER||plants
🍁|MAPLE LEAF|MAPLE LEAVES|plants
🌹|ROSE||flowers
🌻|SUNFLOWER||flowers
🌷|TULIP||flowers
🌸|BLOSSOM||flowers
🌺|HIBISCUS|-|flowers
🌼|DAISY|DAISIES|flowers
🪷|LOTUS|-|flowers
☀️|SUN||sky
🌙|MOON||sky
⭐|STAR||sky
☁️|CLOUD||sky
🌈|RAINBOW||sky
⚡|LIGHTNING|-|sky
❄️|SNOWFLAKE||sky
🔥|FIRE|-|nature
💧|DROP||nature
🌊|WAVE||nature
🌍|EARTH|-|space
🪐|PLANET||space
☄️|COMET||space
⛄|SNOWMAN|SNOWMEN|sky
☂️|UMBRELLA||things
👓|GLASSES|-|clothes
🕶️|SUNGLASSES|-|clothes
👔|TIE||clothes
👕|T SHIRT||clothes
👖|JEANS|-|clothes
🧣|SCARF|SCARVES|clothes
🧤|GLOVES|-|clothes
🧥|COAT||clothes
🧦|SOCKS|-|clothes
👗|DRESS|DRESSES|clothes
👘|KIMONO||clothes
🥻|SAREE||clothes
👙|BIKINI||clothes
👛|PURSE||clothes
👜|HANDBAG||clothes
🎒|SCHOOL BAG||school
👞|SHOE||clothes
👟|SNEAKER||clothes
👠|HIGH HEEL||clothes
👢|BOOT||clothes
👑|CROWN||things
🎩|TOP HAT||clothes
🧢|CAP||clothes
⛑️|HELMET||clothes
💍|RING||things
💄|LIPSTICK||things
💼|BRIEFCASE||things
📱|MOBILE PHONE||tech
💻|LAPTOP||tech
⌨️|KEYBOARD||tech
🖥️|COMPUTER||tech
🖨️|PRINTER||tech
🖱️|MOUSE|-|tech
📷|CAMERA||tech
📺|TELEVISION||tech
📻|RADIO||tech
⏰|ALARM CLOCK||things
⌛|HOURGLASS|HOURGLASSES|things
🔋|BATTERY|BATTERIES|tech
🔌|PLUG||tech
💡|BULB||home
🔦|TORCH|TORCHES|things
📚|BOOKS|-|school
📖|BOOK||school
📝|MEMO||school
✏️|PENCIL||school
🖍️|CRAYON||school
🖌️|PAINTBRUSH|PAINTBRUSHES|school
📏|RULER||school
📐|SET SQUARE||school
✂️|SCISSORS|-|school
📎|PAPER CLIP||school
📌|PIN||school
📅|CALENDAR||things
📦|BOX|BOXES|things
✉️|ENVELOPE||things
📮|POSTBOX|POSTBOXES|things
🔑|KEY||things
🔒|LOCK||things
🔨|HAMMER||tools
🪓|AXE||tools
🔧|SPANNER||tools
🪛|SCREWDRIVER||tools
🔩|BOLT||tools
🧲|MAGNET||tools
🪜|LADDER||tools
🧰|TOOLBOX|TOOLBOXES|tools
⚙️|GEAR||tools
💊|PILL||health
💉|SYRINGE||health
🩺|STETHOSCOPE||health
🧪|TEST TUBE||science
🔬|MICROSCOPE||science
🔭|TELESCOPE||science
🧬|DNA|-|science
🚪|DOOR||home
🪑|CHAIR||home
🛏️|BED||home
🛋️|SOFA||home
🚽|TOILET||home
🛁|BATHTUB||home
🧹|BROOM||home
🧺|BASKET||home
🧻|TISSUE ROLL||home
🧼|SOAP|-|home
🧽|SPONGE||home
🪥|TOOTHBRUSH|TOOTHBRUSHES|home
🪞|MIRROR||home
🪟|WINDOW||home
🍴|FORK AND KNIFE|-|kitchen
🥄|SPOON||kitchen
🔪|KNIFE|KNIVES|kitchen
🍽️|PLATE||kitchen
🥣|BOWL||kitchen
🫖|TEAPOT||kitchen
🍶|BOTTLE||kitchen
🧊|ICE CUBE||kitchen
🎸|GUITAR||music
🎹|PIANO||music
🎺|TRUMPET||music
🎻|VIOLIN||music
🥁|DRUM||music
🎷|SAXOPHONE||music
🪕|BANJO||music
🎤|MICROPHONE||music
🎧|HEADPHONES|-|music
🔔|BELL||music
📯|HORN||music
💰|MONEY BAG||money
💎|DIAMOND||money
🪙|COIN||money
💳|CREDIT CARD||money
🏆|TROPHY|TROPHIES|sports
🥇|GOLD MEDAL||sports
🎨|PALETTE||art
🎭|MASKS|-|art
🎬|CLAPPERBOARD||art
🎟️|TICKET||art
🧸|TEDDY BEAR||toys
🪀|YO YO||toys
🪆|NESTING DOLL||toys
🤖|ROBOT||toys
👻|GHOST||fantasy
👽|ALIEN||fantasy
🧛|VAMPIRE||fantasy
🧜|MERMAID||fantasy
🧚|FAIRY|FAIRIES|fantasy
🧞|GENIE||fantasy
🐉|DRAGON||fantasy
💀|SKULL||fantasy
🤡|CLOWN||fantasy
❤️|HEART||shapes
`;

/** Colour emojis for colour + thing puzzles. */
export const COLOURS: [string, string][] = [
  ['🔴', 'RED'], ['🔵', 'BLUE'], ['🟢', 'GREEN'], ['🟡', 'YELLOW'], ['🟠', 'ORANGE'],
  ['🟣', 'PURPLE'], ['⚫', 'BLACK'], ['⚪', 'WHITE'], ['🟤', 'BROWN'],
];
/** Things that make sense in any colour. */
export const COLOURABLE = 'CAR|BUS|TRUCK|SCOOTER|BICYCLE|TAXI|BALLOON|GIFT|KITE|CANDLE|HOUSE|TENT|UMBRELLA|DRESS|SCARF|COAT|SOCKS|T SHIRT|CAP|SHOE|SNEAKER|BOOT|HANDBAG|PURSE|SCHOOL BAG|BOOK|PENCIL|CRAYON|BOX|ENVELOPE|DOOR|CHAIR|BED|SOFA|BOWL|PLATE|BOTTLE|GUITAR|DRUM|BUTTERFLY|FISH|BIRD|ROSE|TULIP|STAR|HEART|DIAMOND|CANDY|LOLLIPOP|CUPCAKE|APPLE|TEDDY BEAR|ROBOT|ALIEN|DRAGON|GHOST|MOBILE PHONE|LAPTOP|CAMERA|KEY|LOCK|SPONGE|TOOTHBRUSH|BASKET|HELMET|TIE|GLOVES'.split('|');

/** Group names for "what do these have in common?" puzzles. */
export const GROUPS: Record<string, string> = {
  animals: 'ANIMALS', birds: 'BIRDS', insects: 'INSECTS', sea: 'SEA LIFE', fruits: 'FRUITS', veg: 'VEGETABLES',
  food: 'FOOD', sweets: 'SWEETS', drinks: 'DRINKS', sports: 'SPORTS', vehicles: 'VEHICLES', buildings: 'BUILDINGS',
  plants: 'PLANTS', flowers: 'FLOWERS', sky: 'WEATHER', clothes: 'CLOTHES', tech: 'GADGETS', school: 'STATIONERY',
  tools: 'TOOLS', home: 'HOUSEHOLD ITEMS', kitchen: 'KITCHEN', music: 'MUSIC', fantasy: 'FANTASY', toys: 'TOYS',
  party: 'PARTY', money: 'MONEY', health: 'MEDICINE', science: 'SCIENCE LAB',
};

/** Compound words made of two pictures. */
export const COMPOUNDS = `
☀️🌻|SUNFLOWER
⭐🐟|STARFISH
🔥🪵|FIREWOOD
🐝🏠|BEEHIVE
🌙💡|MOONLIGHT
☀️💡|SUNLIGHT
🔥🦟|FIREFLY
🐉🪰|DRAGONFLY
🐎👞|HORSESHOE
🦶⚽|FOOTBALL
🖐️👜|HANDBAG
🔑🕳️|KEYHOLE
🥚🐚|EGGSHELL
💧🍈|WATERMELON
☁️⬆️🏢|SKYSCRAPER
☃️👨|SNOWMAN
❄️⚽|SNOWBALL
🌧️🧥|RAINCOAT
🦷🖌️|TOOTHBRUSH
🦷🧴|TOOTHPASTE
🐶🏠|DOGHOUSE
🌞🕶️|SUNGLASSES
⛈️⚡|THUNDERSTORM
🛏️🕰️|BEDTIME
🛏️🏠|BEDROOM
🛁🏠|BATHROOM
✋✍️|HANDWRITING
🌙🚶|MOONWALK
☀️🔥|SUNBURN
🐠🥣|FISHBOWL
🐦🏠|BIRDHOUSE
🍪🫙|COOKIE JAR
🌳🏠|TREEHOUSE
🌾🏡|FARMHOUSE
🔒🔑|LOCKSMITH
🌊🏖️|SEASIDE
🌊🐚|SEASHELL
🌊🐴|SEAHORSE
🌊🌿|SEAWEED
🍯🌙|HONEYMOON
🍯🐝|HONEYBEE
`;
