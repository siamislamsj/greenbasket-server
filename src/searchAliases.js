const products = [
  ["egg", "dim", "deem", "dimer", "ডিম", "murgir dim", "deshi dim"],
  ["milk", "dudh", "doodh", "dud", "দুধ"],
  ["potato", "alu", "aloo", "aalu", "আলু"],
  ["tomato", "tomato", "tomatu", "টমেটো", "টমাটো"],
  ["onion", "peyaj", "piyaj", "piaz", "peaj", "পেঁয়াজ", "পেয়াজ"],
  ["carrot", "gajor", "gajar", "গাজর"],
  ["cucumber", "shosha", "sosha", "shoshaa", "শসা"],
  ["rice", "chal", "chaal", "চাল"],
  ["lentil", "dal", "daal", "mosur dal", "masur dal", "masoor dal", "মসুর ডাল", "ডাল"],
  ["chickpea", "chola", "chhola", "ছোলা", "boot"],
  ["chicken", "murgi", "murghi", "murgir mangsho", "broiler murgi", "মুরগি", "মুরগির মাংস"],
  ["fish", "mach", "maach", "machh", "maachh", "মাছ"],
  ["banana", "kola", "kalaa", "কলা", "sagor kola"],
  ["apple", "apel", "apell", "আপেল"],
  ["mango", "aam", "am", "আম", "paka aam"],
  ["orange", "komola", "kamala", "কমলা", "komola lebu"],
  ["lemon", "lebu", "leboo", "লেবু"],
  ["pineapple", "anaros", "anoras", "আনারস"],
  ["pomegranate", "dalim", "bedana", "ডালিম", "বেদানা"],
  ["strawberr", "strobari", "strawberi", "স্ট্রবেরি"],
  ["bell pepper", "capsicum", "capsikam", "ক্যাপসিকাম"],
  ["broccoli", "brokoli", "ব্রকলি"],
  ["bread", "pauruti", "pauroti", "ruti", "পাউরুটি", "রুটি"],
  ["baguette", "baget", "ব্যাগেট"],
  ["croissant", "krosant", "croisant", "ক্রসাঁ"],
  ["tea", "cha", "chaa", "cha pata", "চা", "চা পাতা"],
  ["coffee", "kofi", "koffee", "কফি"],
  ["juice", "jus", "joos", "জুস"],
  ["chips", "alu chips", "চিপস"],
  ["popcorn", "popkorn", "পপকর্ন"],
  ["chocolate", "choklet", "choclet", "choklat", "চকলেট"],
  ["soap", "saban", "shaban", "sabon", "সাবান"],
  ["dishwashing", "bashon dhoyar saban", "bason dhoyar liquid", "বাসন ধোয়ার সাবান"],
  ["sponge", "spong", "স্পঞ্জ"],
  ["sugar", "chini", "চিনি"],
  ["oil", "tel", "teil", "তেল"],
  ["salt", "lobon", "laban", "লবণ"],
  ["flour", "ata", "aata", "আটা"],
  ["garlic", "roshun", "rosun", "রসুন"],
  ["ginger", "ada", "আদা"],
  ["chili", "morich", "morichh", "মরিচ"],
];
const categories = [
  ["Vegetables", "sobji", "shobji", "shobzi", "shak sobji", "সবজি", "শাকসবজি"],
  ["Fresh fruit", "fol", "phal", "ফল"],
  ["Meat & fish", "mangsho", "mangso", "মাংস"],
  ["Dairy & eggs", "dugdhajat", "দুগ্ধজাত"],
  ["Snacks", "nasta", "nashta", "নাস্তা"],
  ["Drinks", "paniyo", "পানীয়", "পানীয়"],
];
const normalize = (value) => value.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
const aliases = new Map();
for (const [term, ...words] of products) {
  for (const word of words) aliases.set(normalize(word), { term, nameOnly: true });
}
for (const [term, ...words] of categories) {
  for (const word of words) aliases.set(normalize(word), { term, nameOnly: false });
}
export function searchAlias(value) {
  const input = normalize(value);
  return aliases.get(input) || null;
}
