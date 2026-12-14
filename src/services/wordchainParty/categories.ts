// COPY of the phone app's src/lib/wordchain/categories.ts (main-app repo) — keep the two identical
// (only the imports differ: ".js" for Node ESM). The server runs it for online Word Chain rooms.
/**
 * Category word lists for Word Chain category levels ("Animals only" etc.).
 * Single words, lowercase a–z. Every word here is also accepted by the
 * dictionary, so Indian words like "dosa" or "nellore" work everywhere.
 */
export type Category = 'animals' | 'food' | 'countries' | 'cities';

const w = (s: string) => s.trim().split(/\s+/);

export const CATEGORY_WORDS: Record<Category, string[]> = {
  animals: w(`
    aardvark albatross alligator alpaca anaconda ant anteater antelope ape armadillo
    baboon badger bat bear beaver bee beetle bison boar bobcat buffalo bull bullfrog butterfly buzzard
    camel canary capybara caribou cat caterpillar catfish centipede chameleon cheetah chicken chimpanzee chinchilla chipmunk cobra cockatoo cockroach cod cow coyote crab crane crocodile crow cuckoo
    deer dingo dog dolphin donkey dove dragonfly duck eagle earthworm eel egret elephant elk emu ermine
    falcon ferret finch firefly flamingo fly fox frog gazelle gecko gerbil gibbon giraffe gnat gnu goat goldfish goose gorilla grasshopper grouse gull guppy
    hamster hare hawk hedgehog hen heron herring hippo hippopotamus hornet horse hound hummingbird hyena
    ibex ibis iguana impala insect jackal jaguar jellyfish kangaroo kingfisher kite kiwi koala koel krill
    ladybird ladybug lamb langur lemur leopard lion lizard llama lobster locust loris lynx
    macaque macaw magpie mallard mammoth manatee mantis marmot meerkat mink mole mongoose monkey moose mosquito moth mouse mule mynah
    narwhal newt nightingale nilgai numbat ocelot octopus opossum orangutan orca oriole oryx ostrich otter owl ox oyster
    panda panther parakeet parrot partridge peacock peafowl pelican penguin pheasant pig pigeon piranha platypus polecat pony porcupine porpoise possum prawn puffin puma python
    quail rabbit raccoon ram rat rattlesnake raven reindeer rhino rhinoceros robin rooster salamander salmon sambar sardine scorpion seahorse seal shark sheep shrew shrimp skunk sloth slug snail snake sparrow spider squid squirrel stag starfish stork swallow swan swordfish
    tadpole tapir tarantula termite tern tiger toad tortoise toucan trout tuna turkey turtle
    unicorn urchin vulture wallaby walrus warthog wasp weasel whale wildcat wolf wolverine wombat woodpecker worm wren yak zebra zebu
  `),
  food: w(`
    almond apple apricot avocado bajra banana barfi barley basil bean beetroot berry bhatura bhel biryani biscuit bread brinjal broccoli bun burger butter
    cabbage cake capsicum cardamom carrot cashew cauliflower celery chaat chai chapati cheese cherry chicken chickpea chikki chilli chips chocolate chutney cinnamon clove coconut coffee coriander corn cucumber cumin curd curry custard
    date dhal dhokla dosa doughnut dumpling egg eggplant falooda fennel fig fish flour fries fudge garlic ghee ginger gooseberry gram grape grapefruit guava gulab gulkand
    halwa honey icecream idli imarti jaggery jalebi jam jamun jelly juice kachori kebab ketchup khakhra kheer khichdi khoya kiwi kulcha kulfi kurma
    laddu lassi leek lemon lentil lettuce lime litchi lychee macaroni maize makhana malai mango masala mayonnaise melon milk millet mint modak momo muffin mushroom mustard mutton
    naan noodles nut nutmeg oats okra olive omelette onion orange oregano pakora paneer papad papaya paratha pasta pastry pea peach peanut pear pepper peda pickle pie pineapple pistachio pizza plum pomegranate poha popcorn potato pudding pulao pumpkin puri
    radish ragi raisin raita rajma rasgulla rasam rice roti saag sabudana saffron salad salt samosa sandwich sapota sauce sausage semolina sesame sevai soup spinach sprouts strawberry sugar sweet
    tamarind tea tikka toast tofu tomato turmeric turnip upma uttapam vada vanilla vegetable vermicelli vinegar waffle walnut watermelon wheat yam yoghurt yogurt zucchini
  `),
  countries: w(`
    afghanistan albania algeria andorra angola argentina armenia australia austria azerbaijan
    bahamas bahrain bangladesh barbados belarus belgium belize benin bhutan bolivia bosnia botswana brazil brunei bulgaria burundi
    cambodia cameroon canada chad chile china colombia comoros congo croatia cuba cyprus czechia denmark djibouti dominica
    ecuador egypt england eritrea estonia eswatini ethiopia fiji finland france gabon gambia georgia germany ghana greece grenada guatemala guinea guyana
    haiti honduras hungary iceland india indonesia iran iraq ireland israel italy jamaica japan jordan kazakhstan kenya kiribati kosovo kuwait kyrgyzstan
    laos latvia lebanon lesotho liberia libya liechtenstein lithuania luxembourg madagascar malawi malaysia maldives mali malta mauritania mauritius mexico micronesia moldova monaco mongolia montenegro morocco mozambique myanmar
    namibia nauru nepal netherlands nicaragua niger nigeria norway oman pakistan palau panama paraguay peru philippines poland portugal qatar romania russia rwanda
    samoa scotland senegal serbia seychelles singapore slovakia slovenia somalia spain sudan suriname sweden switzerland syria
    taiwan tajikistan tanzania thailand togo tonga trinidad tunisia turkey turkmenistan tuvalu uganda ukraine uruguay uzbekistan vanuatu venezuela vietnam wales yemen zambia zimbabwe
  `),
  cities: w(`
    agra ahmedabad ajmer akola aligarh allahabad alappuzha almora alwar ambala amravati amritsar anand anantapur asansol aurangabad ayodhya
    bangalore bengaluru bareilly belgaum bellary bhilai bhopal bhubaneswar bhuj bikaner bilaspur bokaro chandigarh chennai chittoor coimbatore cuttack
    darjeeling dehradun delhi dhanbad dharwad dibrugarh durgapur dwarka eluru erode faridabad gangtok gaya ghaziabad goa gorakhpur gulbarga guntur gurgaon guwahati gwalior
    haridwar hisar hubli hyderabad imphal indore itanagar jabalpur jaipur jaisalmer jalandhar jammu jamnagar jamshedpur jhansi jodhpur jorhat kakinada kanpur kanyakumari karimnagar karnal kochi kohima kolhapur kolkata kollam kota kottayam kozhikode kurnool
    leh lucknow ludhiana madurai mangalore mathura meerut mumbai munnar mysore mysuru nagpur nainital nanded nashik nellore noida ongole ooty panaji patiala patna pondicherry puducherry pune puri raipur rajahmundry rajkot ranchi rishikesh rourkela
    salem shillong shimla siliguri solapur srinagar surat thane thanjavur thrissur tirupati trichy udaipur ujjain vadodara varanasi vellore vijayawada visakhapatnam warangal
    abuja accra amsterdam ankara athens auckland baghdad bangkok barcelona beijing beirut berlin bogota boston brisbane brussels budapest cairo calgary canberra capetown chicago colombo copenhagen dhaka doha dubai dublin
    edinburgh florence frankfurt geneva glasgow hanoi havana helsinki istanbul jakarta jeddah johannesburg kabul karachi kathmandu kyoto lagos lahore lima lisbon liverpool london madrid manchester manila melbourne miami milan montreal moscow munich muscat nairobi naples osaka oslo ottawa
    paris perth prague riyadh rome santiago seattle seoul shanghai sharjah singapore stockholm sydney tehran tokyo toronto vancouver venice vienna warsaw washington wellington yangon zurich
  `),
};

export const CATEGORY_INFO: Record<Category, { label: string; icon: string }> = {
  animals: { label: 'Animals only', icon: '🐘' },
  food: { label: 'Food only', icon: '🍛' },
  countries: { label: 'Countries only', icon: '🌍' },
  cities: { label: 'Cities only', icon: '🏙️' },
};
