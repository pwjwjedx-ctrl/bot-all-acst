const { PermissionFlagsBits } = require('discord.js');
const config = require('./config');
const mod = require('./moderation');
const music = require('./music');

const PREFIX = config.PREFIX;

const MOD_COMMANDS = [
  'lock',
  'unlock',
  'antiraid',
  'whitelist',
  'quarantine',
  'purge',
  'kick',
  'ban',
  'warn',
  'clear',
  'raidmode',
];

// "رول @user <role name>" — assign/remove a role, respecting hierarchy.
async function handleRoleCommand(message) {
  const text = message.content.trim();
  if (!text.startsWith('رول')) return false;

  if (!message.member.permissions.has(PermissionFlagsBits.ManageRoles)) {
    message.reply('ما عندك صلاحية Manage Roles.');
    return true;
  }

  const target = message.mentions.members.first();
  if (!target) {
    message.reply('استخدم: رول @user اسم_الرول');
    return true;
  }

  const roleName = text.replace('رول', '').replace(/<@!?\d+>/, '').trim();
  if (!roleName) {
    message.reply('حدد اسم الرول.');
    return true;
  }

  const role = message.guild.roles.cache.find(
    (r) => r.name.toLowerCase() === roleName.toLowerCase()
  );
  if (!role) {
    message.reply(`ما لقيت رول اسمه "${roleName}".`);
    return true;
  }

  const me = message.guild.members.me;
  if (role.position >= me.roles.highest.position) {
    message.reply('الرول هذا أعلى من رولي، ما أقدر أتحكم فيه.');
    return true;
  }
  if (
    role.position >= message.member.roles.highest.position &&
    message.guild.ownerId !== message.author.id
  ) {
    message.reply('ما تقدر تعطي رول أعلى من أعلى رول عندك.');
    return true;
  }

  if (target.roles.cache.has(role.id)) {
    await target.roles.remove(role);
    message.reply(`شلت رول **${role.name}** من ${target.user.tag}`);
  } else {
    await target.roles.add(role);
    message.reply(`عطيت ${target.user.tag} رول **${role.name}**`);
  }
  return true;
}

async function handleCommand(message) {
  if (message.author.bot || !message.guild) return;
  if (await handleRoleCommand(message)) return;
  if (!message.content.startsWith(PREFIX)) return;

  const args = message.content.slice(PREFIX.length).trim().split(/\s+/);
  const cmd = args.shift().toLowerCase();
  if (!cmd) return;

  if (MOD_COMMANDS.includes(cmd) && !message.member.permissions.has(PermissionFlagsBits.ManageGuild)) {
    return message.reply('ما عندك صلاحية (Manage Server).');
  }

  switch (cmd) {
    case 'lock':
      return mod.cmdLock(message);
    case 'unlock':
      return mod.cmdUnlock(message);
    case 'antiraid':
      return mod.cmdAntiraid(message, args);
    case 'whitelist':
      return mod.cmdWhitelist(message, args);
    case 'quarantine':
      return mod.cmdQuarantine(message);
    case 'purge':
      return mod.cmdPurge(message, args);
    case 'kick':
      return mod.cmdKick(message);
    case 'ban':
      return mod.cmdBan(message);
    case 'warn':
      return mod.cmdWarn(message);
    case 'clear':
      return mod.cmdClear(message);
    case 'raidmode':
      return mod.cmdRaidmode(message, args);
    case 'play':
      return music.play(message, args.join(' '));
    case 'skip':
      return music.skip(message);
    case 'stop':
      return music.stop(message);
    case 'queue':
      return music.queueList(message);
    case 'volume':
      return music.volume(message, args);
    default:
      return;
  }
}

module.exports = { handleCommand };
