const { randomBytes, randomInt } = require("node:crypto");

const PASSPHRASE_WORDS = [
  "amber", "apple", "arrow", "atlas", "baker", "beach", "birch", "bird",
  "black", "bloom", "blue", "brave", "brick", "brook", "cabin", "cactus",
  "calm", "canoe", "cedar", "chalk", "charm", "cider", "civic", "clay",
  "cloud", "clover", "cobalt", "comet", "coral", "crane", "creek", "crisp",
  "daisy", "delta", "dove", "dream", "drift", "eagle", "earth", "ember",
  "falcon", "field", "finch", "flame", "flora", "forest", "frame", "fresh",
  "frost", "garden", "gentle", "glade", "globe", "gold", "grape", "green",
  "harbor", "hazel", "heart", "honey", "island", "ivory", "jolly", "joy",
  "jungle", "kettle", "kiwi", "koala", "lagoon", "lake", "lantern", "leaf",
  "lemon", "light", "lilac", "linen", "lotus", "maple", "marble", "meadow",
  "melon", "merit", "mint", "moon", "moss", "mountain", "music", "nectar",
  "north", "olive", "onyx", "orbit", "panda", "paper", "pearl", "pepper",
  "piano", "pilot", "pine", "planet", "plum", "pocket", "pond", "poppy",
  "prairie", "quiet", "rabbit", "rain", "raven", "river", "robin", "rocket",
  "saffron", "sailor", "silver", "simple", "sky", "smooth", "solar", "spruce",
  "stone", "summer", "sunny", "swift", "tiger", "timber", "tulip", "velvet",
  "violet", "willow", "window", "winter", "yellow", "zenith"
];

function makeEmployeeId() {
  return `DX-${randomBytes(6).toString("hex").toUpperCase()}`;
}

function makeTemporaryPassword() {
  const words = Array.from({ length: 5 }, () => PASSPHRASE_WORDS[randomInt(PASSPHRASE_WORDS.length)]);
  const shortPin = String(randomInt(100)).padStart(2, "0");
  const [first, ...rest] = words;
  return `${first[0].toUpperCase()}${first.slice(1)}-${rest.join("-")}-${shortPin}`;
}

function employeeLoginEmail(employeeId) {
  if (!/^DX-[A-F0-9]{12}$/.test(employeeId)) {
    throw new TypeError("Invalid Detonix employee ID.");
  }
  return `${employeeId.toLowerCase().replace("-", "")}@login.detonix.invalid`;
}

module.exports = { makeEmployeeId, makeTemporaryPassword, employeeLoginEmail };
