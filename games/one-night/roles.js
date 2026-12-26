// The role book, shared by the engine (rules) and the client (names and
// lines). `order` is the night step the role wakes in (0 = no night step).
// A role acts as the card it was dealt, even if the card was moved before its
// step; teams are judged on the card in front of you at the end.

export const ROLES = {
  wolf: {
    name: 'Wolf', team: 'wolves', order: 1,
    line: 'You see the other wolves. Alone, you may peek at one middle card.',
    call: 'Wolves, open your eyes',
  },
  sidekick: {
    name: 'Sidekick', team: 'wolves', order: 2,
    line: 'You learn who the wolves are. They never learn you.',
    call: 'Sidekick, find your wolves',
  },
  twin: {
    name: 'Twin', team: 'village', order: 3,
    line: 'You see the other twin. Trust them, if you can.',
    call: 'Twins, find each other',
  },
  oracle: {
    name: 'Oracle', team: 'village', order: 4,
    line: 'Look at one player\'s card, or at two middle cards.',
    call: 'Oracle, take a look',
  },
  pickpocket: {
    name: 'Pickpocket', team: 'village', order: 5,
    line: 'Swap your card with another player\'s, then look at your new card.',
    call: 'Pickpocket, make your move',
  },
  prankster: {
    name: 'Prankster', team: 'village', order: 6,
    line: 'Swap two other players\' cards without looking at either.',
    call: 'Prankster, cause some trouble',
  },
  sleepwalker: {
    name: 'Sleepwalker', team: 'village', order: 7,
    line: 'Swap your card with a middle card, without looking at it.',
    call: 'Sleepwalker, wander off',
  },
  'night-owl': {
    name: 'Night Owl', team: 'village', order: 8,
    line: 'At the end of the night, you look at the card in front of you.',
    call: 'Night Owl, check your card',
  },
  jester: {
    name: 'Jester', team: 'jester', order: 0,
    line: 'You win only if the table votes you out.',
    call: '',
  },
  avenger: {
    name: 'Avenger', team: 'village', order: 0,
    line: 'If you are voted out, the player you voted for goes down with you.',
    call: '',
  },
  villager: {
    name: 'Villager', team: 'village', order: 0,
    line: 'No power but your voice and your vote.',
    call: '',
  },
};

// The side a card plays for at the end of the night.
export const teamOfRole = (role) => (ROLES[role] ? ROLES[role].team : 'village');
