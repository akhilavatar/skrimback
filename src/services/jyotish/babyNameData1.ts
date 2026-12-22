// Jyotish Mitra round 44 — built-in baby names, part 1 (A, I, U, E, O, Va, Ka, Gha, Chha, Ha).
// One name a line: Name|gender (b boy, g girl, a any)|short meaning in our own words|styles
// Styles: s Sanskrit (used all over India), h Hindi, t Telugu, m Tamil, k Kannada, n modern.
// A line with no styles is Sanskrit. Meanings are short summaries written for this app.
export const NAMES_1 = `
Aarav|b|peaceful, calm|sn
Aadi|b|the first, the beginning|sn
Aadhya|g|the first power, Durga|sn
Aarya|g|noble, honoured|sn
Aaryan|b|noble one|sn
Abhay|b|fearless|s
Abhinav|b|new, fresh|s
Abhishek|b|sacred bath, anointing|s
Achyut|b|one who never falls, Vishnu|s
Aditi|g|boundless, mother of the gods|s
Aditya|b|the Sun|s
Advait|b|without a second, unique|sn
Advika|g|unique, one of a kind|n
Agastya|b|name of a great sage|s
Ahana|g|first light of morning|sn
Ajay|b|unbeatable|sh
Akash|b|the sky|sh
Akshara|g|letter, imperishable|st
Akshay|b|never ending|s
Amar|b|immortal|sh
Ambika|g|mother, Parvati|s
Amit|b|without limit|sh
Amrita|g|nectar of immortality|s
Anagha|g|sinless, pure|sk
Ananya|g|matchless|sn
Anand|b|joy|s
Ananta|a|endless|s
Anika|g|grace, gracious|n
Anirudh|b|one who cannot be stopped|s
Anjali|g|offering with joined hands|s
Ankit|b|marked, dedicated|h
Anu|g|tiny, an atom|st
Anupama|g|beyond comparison|s
Anushka|g|loving, favour|h
Aparna|g|Parvati, who fasted without even a leaf|s
Arjun|b|bright, the Pandava archer|s
Arnav|b|the ocean|sn
Arpita|g|offered, dedicated|s
Arun|b|dawn, the colour of sunrise|s
Aruna|g|dawn|st
Arundhati|g|faithful star, wife of Vasishtha|s
Ashok|b|without sorrow|s
Ashwin|b|horseman, a month name|s
Atharv|b|knower of the Atharva Veda|sn
Avani|g|the earth|s
Avinash|b|indestructible|s
Ayaan|b|gift of God|n
Ayush|b|long life|sn
Azhagan|b|handsome one|m
Anbu|a|love, kindness|m
Arivu|a|wisdom|m
Amudha|g|nectar|m
Aishwarya|g|wealth, prosperity|s
Akhila|g|complete, whole|st
Alekhya|g|a picture, beautiful as a painting|t
Amulya|g|priceless|sk
Archana|g|worship|s
Asha|g|hope|s
Ashwini|g|first Nakshatra, healer|s
Avantika|g|the old city of Ujjain|s
Aishani|g|Durga|n
Aadvik|b|unique|n
Aagam|b|arrival, scripture|s
Abhiram|b|delightful, pleasing|st
Abhijit|b|victorious, a star|s
Adarsh|b|ideal|s
Adhira|g|lightning|n
Aishwin|b|victorious|n
Anvi|g|goddess of the forest|n
Aarna|g|goddess Lakshmi, the sea|n
Ishaan|b|the north-east, Shiva|sn
Isha|g|the goddess, purity|sn
Ishita|g|desired, mastery|s
Ira|g|the earth, Saraswati|sn
Indira|g|Lakshmi, beauty|s
Indu|g|the Moon|s
Indra|b|king of the gods|s
Ilakkiya|g|literature|m
Iniya|g|sweet, pleasant|m
Ishan|b|the sun, Shiva|s
Ishwar|b|the Lord|s
Ivaan|b|gift of God|n
Iksha|g|sight, vision|n
Ishika|g|a painter's brush|n
Iravati|g|a river|s
Inesh|b|king of kings|s
Indrajit|b|conqueror of Indra|s
Inika|g|little earth|n
Ilavarasi|g|young princess|m
Ilango|b|young prince|m
Uday|b|rising, dawn|s
Udit|b|risen, shining|s
Uma|g|Parvati|s
Urvi|g|the earth|s
Urmila|g|wife of Lakshmana|s
Ujwal|b|bright|s
Ujjwala|g|bright, shining|s
Utkarsh|b|rise, excellence|sn
Uttam|b|best|s
Upasana|g|worship|s
Ushas|g|dawn|s
Usha|g|dawn|s
Umesh|b|lord of Uma, Shiva|s
Uddhav|b|friend of Krishna|s
Urja|g|energy|n
Unnati|g|progress|n
Udaya|b|rising|tk
Uthaman|b|good, noble man|m
Ekansh|b|one whole|n
Esha|g|wish, desire|sn
Eshana|g|search, desire|s
Eshwar|b|the Lord|s
Ekta|g|unity|h
Ela|g|the earth|s
Ehsaas|a|feeling|n
Eshani|g|Durga|n
Ekanath|b|the one Lord|s
Elango|b|young prince|m
Om|b|the sacred sound|s
Omkar|b|the sound Om|s
Ojas|b|vigour, inner light|sn
Ovi|g|a Marathi folk verse|n
Omisha|g|goddess of birth and death|n
Oviya|g|a painting|m
Varun|b|lord of the waters|s
Vasudev|b|father of Krishna|s
Vaishnavi|g|devotee of Vishnu|s
Vaidehi|g|Sita, princess of Videha|s
Vaibhav|b|riches, splendour|sh
Vallabh|b|beloved|s
Valli|g|creeper, wife of Murugan|m
Vani|g|speech, Saraswati|s
Varsha|g|rain|s
Vasanth|b|spring season|stmk
Vasudha|g|the earth|s
Vandana|g|praise, salutation|s
Vamsi|b|flute, Krishna|t
Vanaja|g|born of the forest|s
Vaishali|g|an ancient city|s
Vatsal|b|affectionate|s
Vayu|b|the wind|s
Vihaan|b|dawn|n
Vidya|g|knowledge|s
Vikram|b|valour|s
Vijay|b|victory|s
Vineet|b|humble|s
Vinay|b|modesty|s
Vishal|b|vast|s
Vishnu|b|the preserver|s
Vibha|g|light, radiance|s
Vimala|g|pure|s
Vinod|b|play, delight|s
Viraj|b|resplendent|s
Vishwa|b|the universe|s
Vishwanath|b|lord of the universe|s
Vidhi|g|destiny, rule|sn
Vibhuti|g|sacred ash, glory|s
Vivaan|b|full of life|n
Vihana|g|morning|n
Vinitha|g|humble|tmk
Vignesh|b|Ganesha, remover of obstacles|tmk
Vijayalakshmi|g|goddess of victory|stmk
Vidyut|b|lightning|s
Vishaka|g|a Nakshatra|s
Vrinda|g|holy basil|s
Vrishank|b|Shiva|s
Vivek|b|discernment|s
Vrushali|g|wife of Karna|s
Vritika|g|thought|n
Vyas|b|the sage who arranged the Vedas|s
Vyom|b|the sky|sn
Venkat|b|lord of Venkata hill|t
Venkatesh|b|lord of Tirumala|tk
Venu|b|flute|stk
Vedant|b|end of the Vedas, wisdom|sn
Vedika|g|altar, sacred|sn
Veda|g|sacred knowledge|s
Vena|g|a river|s
Veena|g|a stringed instrument|s
Vedavati|g|a river, knower of the Vedas|s
Velan|b|Murugan with the spear|m
Vennila|g|white moonlight|m
Vetri|a|victory|m
Velu|b|spear, Murugan|m
Vedhas|b|wise|n
Vihaas|b|smile|n
Kavya|g|poetry|sn
Kartik|b|a month, son of Shiva|s
Kanishk|b|a great king|s
Kamal|b|lotus|s
Kamala|g|lotus, Lakshmi|s
Kanak|a|gold|s
Kanchana|g|golden|stk
Kalyan|b|welfare|st
Kalyani|g|auspicious|s
Kalpana|g|imagination|s
Karan|b|helpful, Karna|h
Karthikeya|b|son of Shiva|s
Kashvi|g|shining|n
Kaveri|g|a sacred river|stmk
Kasturi|g|musk, fragrance|s
Kanmani|g|apple of the eye|m
Kayal|g|a fish, lovely eyes|m
Kathir|b|ray of light|m
Kavin|b|handsome|m
Karuna|g|compassion|s
Kanika|g|a small grain|s
Kanna|b|dear one, Krishna|tmk
Kartavya|b|duty|n
Kian|b|grace of God|n
Kiara|g|bright, clear|n
Kiran|a|ray of light|s
Kirti|g|fame|s
Kishore|b|youth|s
Kishan|b|Krishna|h
Kiaan|b|ancient, king|n
Kinjal|g|river bank|h
Kirtana|g|devotional song|stmk
Kirit|b|crown|s
Kimaya|g|divine|n
Kiyansh|b|part of God|n
Kishori|g|young girl, Radha|s
Kusum|g|flower|s
Kunal|b|lotus, a bird|s
Kumar|b|prince, youth|s
Kumari|g|young maiden|s
Kumud|a|white lotus|s
Kumudini|g|lily pond|s
Kundan|b|pure gold|h
Kuber|b|lord of wealth|s
Kush|b|son of Rama|s
Kushal|b|skilful|s
Kuhu|g|song of the cuckoo|n
Kumaran|b|young prince, Murugan|m
Kuralarasi|g|queen of verses|m
Kunjal|g|cuckoo|h
Keshav|b|Krishna|s
Ketan|b|home, banner|s
Ketaki|g|a fragrant flower|s
Kesar|a|saffron|h
Keerthi|g|fame|tmk
Keya|g|monsoon flower|n
Kedar|b|Shiva, a field|s
Keshini|g|with lovely hair|s
Kethan|b|flag|t
Koushik|b|sage Vishwamitra|st
Komal|g|soft, tender|h
Kokila|g|cuckoo|s
Kousalya|g|mother of Rama|st
Kodhai|g|Andal, the poet saint|m
Kovalan|b|a hero of the Silappatikaram|m
Ghanshyam|b|dark as a cloud, Krishna|h
Gharini|g|homemaker|s
Ghana|a|cloud, dense|s
Ghazal|g|a love poem|n
Chhavi|g|reflection, image|h
Chhaya|g|shade, shadow|s
Chhatrapati|b|king, lord of the umbrella|h
Chhanda|g|rhythm, metre|s
Harsh|b|joy|s
Harsha|a|happiness|s
Hari|b|Vishnu|s
Haripriya|g|beloved of Vishnu|s
Hansa|g|swan|s
Hamsini|g|riding a swan, Saraswati|stmk
Harini|g|deer|stmk
Haridas|b|servant of Hari|s
Harish|b|lord Vishnu|s
Harita|g|green|s
Harshita|g|joyful|s
Hamsa|g|swan|st
Hasini|g|smiling|tk
Haasya|g|laughter|n
Himani|g|snow|s
Himanshu|b|the Moon|s
Hima|g|snow|st
Hiral|g|lustrous|h
Hiten|b|well-wisher|s
Hitesh|b|lord of goodness|s
Hiranya|a|gold|s
Himabindu|g|snow drop|t
Hridaan|b|gift from the heart|n
Hrithik|b|from the heart|n
Hridya|g|of the heart|n
Hrishikesh|b|lord of the senses|s
Hutashan|b|fire|s
Hunar|a|skill, talent|n
Hemant|b|early winter|s
Hema|g|gold|s
Hemalatha|g|golden creeper|stmk
Heer|g|diamond|h
Hetal|g|friendly|h
Hemanth|b|winter, golden|tk
Heramb|b|Ganesha|s
Hemangi|g|golden-bodied|s
Hiya|g|heart|n
Hoysala|b|a Kannada royal line|k
Hotri|b|priest of the fire rite|s
Homa|a|sacred fire rite|s
`;
