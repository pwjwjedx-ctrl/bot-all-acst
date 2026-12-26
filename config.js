module.exports = {
  PREFIX: process.env.PREFIX || '!',

  SPAM: {
    windowMs: 6000,
    maxMessages: 6,
    muteMs: 5 * 60 * 1000,
  },

  RAID: {
    windowMs: 10000,
    maxJoins: 8,
    minAccountAgeMs: 3 * 24 * 60 * 60 * 1000, // 3 days
  },

  CAPS: {
    minLength: 10,
    maxRatio: 0.7,
  },

  MASS_MENTION: {
    maxMentions: 5,
  },

  // Fill in your own list. Case-insensitive substring match.
  BAD_WORDS: ['badword1', 'badword2'],

  INVITE_REGEX: /(discord\.gg|discordapp\.com\/invite|discord\.com\/invite)\/[a-zA-Z0-9-]+/i,

  NUKE: {
    windowMs: 15000,
    channelDeleteThreshold: 3,
    roleDeleteThreshold: 3,
    banThreshold: 3,
  },

  QUARANTINE_ROLE_NAME: 'Quarantined',
};
