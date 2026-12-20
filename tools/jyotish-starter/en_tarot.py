# Jyotish Mitra round 30: Tarot keywords in our own words (upright, reversed).
MAJOR = [
    ("a fresh start, trust and a leap into the unknown", "holding back, or rushing in without thinking"),
    ("skill, focus and the power to make things happen", "scattered effort or using skill to mislead"),
    ("intuition, quiet knowing and patience", "ignoring your inner voice or hidden facts"),
    ("care, abundance, creativity and nature", "over-giving or creative blocks"),
    ("structure, order and steady leadership", "rigid control or a lack of discipline"),
    ("tradition, teachers and shared values", "questioning rules or finding your own way"),
    ("love, harmony and an important choice", "imbalance or a choice made against your values"),
    ("determination, control and moving forward", "losing direction or forcing things"),
    ("gentle courage, patience and inner strength", "self-doubt or temper"),
    ("time alone, reflection and inner guidance", "isolation or avoiding needed reflection"),
    ("a turning point, cycles and change of luck", "resisting change or a slow patch"),
    ("fairness, truth and cause and effect", "unfairness or avoiding responsibility"),
    ("pausing, seeing from a new angle and letting go", "stalling or needless sacrifice"),
    ("an ending that makes way for a beginning", "fear of change or holding on too long"),
    ("balance, moderation and patience", "excess or impatience"),
    ("attachments, habits and material pulls", "breaking free from what binds you"),
    ("sudden change, upheaval and revelation", "avoiding change or a delayed shake-up"),
    ("hope, healing and renewed faith", "discouragement or losing faith for a while"),
    ("uncertainty, dreams and the unseen", "clarity returning or confusion lifting"),
    ("joy, success and warmth", "temporary clouds over happiness"),
    ("reflection, awakening and a calling", "self-doubt or ignoring a lesson"),
    ("completion, wholeness and achievement", "loose ends or a delay in finishing"),
]
MAJOR_NAMES = ["The Fool", "The Magician", "The High Priestess", "The Empress", "The Emperor", "The Hierophant", "The Lovers", "The Chariot", "Strength",
               "The Hermit", "Wheel of Fortune", "Justice", "The Hanged Man", "Death", "Temperance", "The Devil", "The Tower", "The Star", "The Moon",
               "The Sun", "Judgement", "The World"]
RANKS = ["Ace", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Page", "Knight", "Queen", "King"]
SUIT = {
    "cups": ("Cups", "feelings and relationships", [
        ("new love or emotional fulfilment", "blocked feelings"), ("a bond or partnership", "imbalance in a relationship"), ("friendship and celebration", "overindulgence or gossip"),
        ("reflection, or missing an offer", "noticing a new chance"), ("regret over a loss", "moving on and healing"), ("happy memories and innocence", "living in the past"),
        ("many choices and daydreams", "clarity about what you want"), ("walking away to seek more", "fear of leaving"), ("contentment and wishes met", "smugness or unmet wishes"),
        ("family happiness and harmony", "strain at home"), ("a sensitive message or creative idea", "emotional immaturity"), ("a romantic offer or invitation", "moodiness or unrealistic hopes"),
        ("compassion and emotional security", "insecurity or dependence"), ("emotional balance and kindness", "moodiness or manipulation")]),
    "wands": ("Wands", "energy, ambition and creativity", [
        ("inspiration and a new venture", "delays or lack of direction"), ("planning and looking ahead", "fear of the unknown"), ("growth and expansion", "obstacles to progress"),
        ("celebration and a stable home", "unsettled times at home"), ("competition and conflict", "avoiding conflict"), ("victory and recognition", "a fall from grace"),
        ("standing your ground", "giving up under pressure"), ("swift action and news", "delays and frustration"), ("resilience and persistence", "exhaustion"),
        ("heavy burdens and responsibility", "learning to share the load"), ("enthusiasm and exploration", "scattered energy"), ("bold action and adventure", "haste and recklessness"),
        ("confidence and warmth", "jealousy or self-doubt"), ("vision and leadership", "impulsiveness")]),
    "swords": ("Swords", "thoughts, truth and challenges", [
        ("clarity and a breakthrough", "confusion"), ("a hard decision or stalemate", "information coming to light"), ("heartbreak and grief", "recovering from pain"),
        ("rest and recovery", "restlessness or burnout"), ("conflict and winning at a cost", "making peace"), ("moving on to calmer waters", "unfinished business"),
        ("strategy or acting alone", "coming clean"), ("feeling trapped", "finding a way out"), ("worry and sleepless nights", "worry easing"),
        ("a painful ending", "recovery after the worst"), ("curiosity and new ideas", "hasty or careless words"), ("ambition and quick action", "impulsiveness"),
        ("independence and clear judgement", "coldness or harsh words"), ("authority, truth and fair decisions", "misuse of power")]),
    "pentacles": ("Pentacles", "money, work and the body", [
        ("a new financial chance", "a missed opportunity"), ("balancing priorities", "overcommitment"), ("teamwork and skill", "poor teamwork"),
        ("saving and security", "holding on too tightly"), ("hardship and worry", "recovery from hardship"), ("generosity and sharing", "strings attached"),
        ("patience and long-term view", "impatience with results"), ("diligence and craftsmanship", "boredom or careless work"), ("independence and comfort", "overspending"),
        ("family wealth and legacy", "family money disputes"), ("study and a new skill", "lack of progress"), ("hard work and routine", "stagnation"),
        ("practical care and security", "work–home imbalance"), ("wealth and steady success", "greed or poor money sense")]),
}
