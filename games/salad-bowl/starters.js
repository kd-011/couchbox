// Starter phrases for the bowl, so the first clue never waits on anyone writing.
// Plain data in the game's own folder (engine.js may import its own folder), not
// curated packs: Salad Bowl has no deck for the platform to merge over. People,
// places, scenes and things that can be described, boiled down to one word,
// or acted out. No brands, no song or film titles.

const everyday = [
  'Losing the car keys', 'Stubbing your toe', 'A Monday morning', 'Waiting for the bus', 'Doing the washing up',
  'Burnt toast', 'A leaky tap', 'The last biscuit', 'Stuck in traffic', 'A surprise party',
  'Missing the train', 'Parallel parking', 'A flat battery', 'A power cut', 'Flat-pack furniture',
  'Walking into a glass door', 'Forgetting someone\'s name', 'A very long queue', 'A wonky shopping trolley', 'Reversing out of a driveway',
  'A wet sock', 'Sleeping through the alarm', 'Untangling headphones', 'A hiccup attack', 'Bad parking',
  'Karaoke night', 'A dad joke', 'A garage sale', 'A wedding speech', 'The school pick-up line',
  'Cleaning the oven', 'A first date', 'Mowing the lawn', 'Putting up a tent', 'A job interview',
  'Lost in a shopping centre', 'Snoring', 'A group photo', 'Rain on washing day', 'A broken umbrella',
];

const aussie = [
  'Backyard cricket', 'A sausage sizzle', 'A surf lifesaver', 'Koala hugging a tree', 'Kangaroo on the road',
  'A meat pie at the footy', 'A flat white', 'Thongs on a hot road', 'A rotary washing line', 'Magpie swooping season',
  'Long weekend traffic', 'A mate\'s ute', 'A bush walk full of flies', 'Camping in the rain', 'A snag in bread',
  'Fish and chips at the beach', 'A cold esky', 'A giant roadside banana', 'A drop bear warning', 'Spider in the car',
  'Barbecue tongs', 'A country pub', 'Beach cricket', 'Footy tipping', 'A tall poppy',
  'Sunburn on the nose', 'An outback road trip', 'A servo pie', 'A redback in the dunny', 'The bottle shop run',
  'Surfers waiting for a wave', 'A school fete', 'A lamington', 'A bush fire siren', 'Shearing a sheep',
  'A wombat in a burrow', 'Christmas at the beach', 'Fair dinkum', 'She\'ll be right', 'A long drive to the coast',
];

const food = [
  'Pineapple on pizza', 'Spaghetti slurp', 'A birthday cake on fire', 'Flipping a pancake', 'Eating a hot chilli',
  'Dunking a biscuit', 'Cracking an egg', 'Chopsticks battle', 'A toasted sandwich', 'Brain freeze',
  'A picnic in the park', 'Burning the roast', 'Licking the bowl', 'A chocolate fountain', 'A cheese platter',
  'Peeling an onion', 'The last slice of pizza', 'A soggy chip', 'A fridge raid at midnight', 'Cooking show winner',
  'Burnt snags', 'A sticky date pudding', 'Dropping an ice cream', 'Carving the turkey', 'Too much salt',
  'A pie falling apart', 'Breakfast in bed', 'Spilling the soup', 'Taste testing', 'A kitchen disaster',
  'Popcorn at the movies', 'A takeaway delivery', 'Tea with a biscuit', 'A watermelon seed spit', 'Sharing a milkshake',
  'Cutting the cake', 'A tin you cannot open', 'A noodle slurp', 'Food truck queue', 'Eating with your hands',
];

const screen = [
  'A plot twist', 'A cooking show meltdown', 'A zombie apocalypse', 'A car chase', 'A game show host',
  'A cliffhanger', 'A superhero landing', 'A pirate captain', 'A wizard school', 'An alien invasion',
  'A spoiler alert', 'A reality TV argument', 'A villain\'s evil laugh', 'A kiss in the rain', 'Binge watching all night',
  'Shouting at the telly', 'A sports commentator', 'A weather presenter in a storm', 'A news reporter in a cyclone', 'A talent show judge',
  'A haunted house', 'A detective with a magnifying glass', 'A long movie trailer', 'Falling asleep at the cinema', 'The red carpet',
  'A director yelling cut', 'A stunt double', 'A sad cartoon ending', 'A cowboy showdown', 'A heist crew',
  'A time travel mix-up', 'A spy in a tuxedo', 'A dancing competition', 'A shark attack scene', 'Rewinding the tape',
  'A game show buzzer', 'A talking animal', 'A giant monster', 'An action hero walking from an explosion', 'The credits rolling',
];

export const STARTERS = { everyday, aussie, food, screen, mixed: [...everyday, ...aussie, ...food, ...screen] };

export const THEMES = [
  { value: 'mixed', label: 'Mixed' },
  { value: 'everyday', label: 'Everyday life' },
  { value: 'aussie', label: 'Aussie' },
  { value: 'food', label: 'Food' },
  { value: 'screen', label: 'Telly and film' },
];
