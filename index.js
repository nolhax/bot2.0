require("dotenv").config();
const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  PermissionsBitField,
  ChannelType,
  Partials,
  GuildScheduledEventStatus,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} = require("discord.js");
const fs = require("fs");
const path = require("path");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMessageReactions,
    GatewayIntentBits.GuildScheduledEvents,
    GatewayIntentBits.GuildVoiceStates,
  ],
  partials: [Partials.Message, Partials.Channel, Partials.Reaction],
});

process.on("unhandledRejection", error => {
  console.error("Unhandled rejection:", error);
  if (error?.stack) console.error(error.stack);
});

process.on("uncaughtException", error => {
  console.error("Uncaught exception:", error);
  if (error?.stack) console.error(error.stack);
  process.exit(1);
});

/* =========================
   ENV
========================= */
function requireEnv(name) {
  const value = process.env[name];

  if (!value || typeof value !== "string" || !value.trim()) {
    console.error(`Variable d'environnement manquante: ${name}`);
    process.exit(1);
  }

  return value.trim();
}

function normalizeDiscordToken(value) {
  return value
    .trim()
    .replace(/[\s\u200B-\u200D\uFEFF]/g, "")
    .replace(/^["']|["']$/g, "")
    .replace(/^Bot\s+/i, "");
}

function isSnowflake(value) {
  return /^\d{17,20}$/.test(value);
}

function parseSnowflakeList(value) {
  return (value || "")
    .split(",")
    .map(id => id.trim())
    .filter(Boolean);
}

function validateSnowflake(name, value) {
  if (!isSnowflake(value)) {
    console.error(`ID Discord invalide dans ${name}: ${value}`);
    process.exit(1);
  }

  return value;
}

function validateSnowflakeList(name, values) {
  for (const value of values) {
    if (!isSnowflake(value)) {
      console.error(`ID Discord invalide dans ${name}: ${value}`);
      process.exit(1);
    }
  }

  return values;
}

const REQUIRED_TOKEN = requireEnv("DISCORD_TOKEN");
const OPTIONAL_CLIENT_ID = process.env.DISCORD_CLIENT_ID?.trim();
const REQUIRED_GUILD_IDS = validateSnowflakeList(
  "DISCORD_GUILD_ID",
  parseSnowflakeList(process.env.DISCORD_GUILD_ID)
);
const TOKEN = normalizeDiscordToken(REQUIRED_TOKEN);
const CLIENT_ID = OPTIONAL_CLIENT_ID
  ? validateSnowflake("DISCORD_CLIENT_ID", OPTIONAL_CLIENT_ID)
  : null;
const GUILD_IDS = REQUIRED_GUILD_IDS;
const ALLOWED_ROLE_IDS = validateSnowflakeList(
  "ALLOWED_ROLE_IDS",
  parseSnowflakeList(process.env.ALLOWED_ROLE_IDS)
);

const ARCHIVE_CATEGORY_ID = process.env.ARCHIVE_CATEGORY_ID;
const TERMINATED_CATEGORY_ID =
  process.env.TERMINATED_CATEGORY_ID || "1495419773515726948";
const ABSENCE_CHANNEL_ID = "1495164100643131484";
const LEVEL_UP_CHANNEL_ID = "1104419671832285224";
const COMMAND_LOG_USER_ID = "1114839840614269010";
const PSY_FORM_DESTINATION_CHANNEL_ID = "1495129457747562617";
const PSY_USER_IDS = {
  hedi: "941353657386033242",
  charlotte: "1330531142754893884",
};
const FORM_CHANNEL_PREFIX = "confirmation-formulaire-";
const FORM_ACCESS_ROLE_ID = "1323353205643677788";
const APPOINTMENT_REMINDER_BEFORE_MS = 60 * 60 * 1000;
const DAILY_SUMMARY_HOUR = 20;

const DATA_FILE = "./data.json";
const DATA_BACKUP_FILE = "./data.backup.json";
const MESSAGE_ARCHIVE_DIR = path.join(__dirname, "ARCHIVE");
const LEVEL_RESTORE_FROM_DATE = new Date(2026, 4, 2).getTime();
const MESSAGE_XP = 20;
const VOICE_CHAT_MESSAGE_XP = 4;
const REACTION_XP = 10;
const EVENT_XP = 100;
const VOICE_XP = 50;
const MIN_LEVEL_MESSAGE_LENGTH = 3;
const MESSAGE_XP_COOLDOWN_MS = 60 * 1000;
const VOICE_XP_INTERVAL_MS = 30 * 60 * 1000;
const LEVEL_BAR_SIZE = 16;
const LEVEL_COLORS = {
  low: 0x4da3ff,
  mid: 0xf4c542,
  high: 0x38d996,
  primary: 0x5865f2,
  success: 0x3ddc97,
  gold: 0xffd166,
  info: 0x5dade2,
  warning: 0xf59e0b,
  danger: 0xed4245,
  muted: 0x2b2d31,
};
const messageXpCooldowns = new Map();

/* =========================
   DATA SYSTEM
========================= */
function loadData() {
  if (!fs.existsSync(DATA_FILE)) return { channels: {} };
  return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
}

function saveData(data) {
  let dataToSave = ensureDataShape(data);

  if (fs.existsSync(DATA_FILE)) {
    const existing = ensureDataShape(JSON.parse(fs.readFileSync(DATA_FILE, "utf8")));
    if (
      Object.keys(existing.levels || {}).length &&
      !Object.keys(dataToSave.levels || {}).length
    ) {
      console.warn("Protection data.json: niveaux existants conserves au lieu d'etre remplaces par une liste vide.");
      dataToSave = {
        ...dataToSave,
        levels: existing.levels,
      };
    }

    fs.copyFileSync(DATA_FILE, DATA_BACKUP_FILE);
  }

  fs.writeFileSync(DATA_FILE, JSON.stringify(dataToSave, null, 2));
}

function ensureMessageArchiveDir() {
  if (!fs.existsSync(MESSAGE_ARCHIVE_DIR)) {
    fs.mkdirSync(MESSAGE_ARCHIVE_DIR, { recursive: true });
  }
}

function sanitizeArchiveName(value) {
  return `${value || "utilisateur"}`
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, "_")
    .slice(0, 80);
}

function archiveUserMessage(message) {
  if (!message.guild || message.author.bot) return;

  ensureMessageArchiveDir();

  const archiveDate = new Date(message.createdTimestamp)
    .toISOString()
    .slice(0, 10);
  const dailyArchiveDir = path.join(MESSAGE_ARCHIVE_DIR, archiveDate);
  if (!fs.existsSync(dailyArchiveDir)) {
    fs.mkdirSync(dailyArchiveDir, { recursive: true });
  }

  const username = sanitizeArchiveName(message.author.tag || message.author.username);
  const filePath = path.join(
    dailyArchiveDir,
    `${message.author.id}_${username}.txt`
  );
  const attachments = message.attachments.size
    ? [...message.attachments.values()]
        .map(attachment => `${attachment.name || "fichier"}: ${attachment.url}`)
        .join("\n")
    : "Aucune";
  const content = message.content?.trim() || "[message sans texte]";
  const entry = [
    "==============================",
    `Date: ${new Date(message.createdTimestamp).toLocaleString("fr-FR")}`,
    `Utilisateur: ${message.author.tag} (${message.author.id})`,
    `Serveur: ${message.guild.name} (${message.guild.id})`,
    `Salon: ${message.channel?.name || "inconnu"} (${message.channelId})`,
    `Message ID: ${message.id}`,
    "Contenu:",
    content,
    "Pieces jointes:",
    attachments,
    "",
  ].join("\n");

  fs.appendFileSync(filePath, `${entry}\n`, "utf8");
}

function ensureDataShape(data) {
  if (!data.channels) data.channels = {};
  if (!data.levels) data.levels = {};
  if (!data.appointments) data.appointments = {};
  if (!data.settings) data.settings = {};
  if (!data.settings.maintenance) {
    data.settings.maintenance = {
      enabled: false,
      reason: null,
      updatedAt: null,
      updatedBy: null,
    };
  }
  if (!data.settings.levelRestore) data.settings.levelRestore = {};
  if (!data.dailySummary) data.dailySummary = {};
  return data;
}

function xpForNextLevel(level) {
  const safeLevel = Math.max(1, Number(level) || 1);
  if (safeLevel < 5) return 150 + (safeLevel - 1) * 100;

  const hardLevel = safeLevel - 4;
  const baseXp = 250 + hardLevel * 150 + hardLevel * hardLevel * 75;

  if (safeLevel < 15) return baseXp;

  const veryHardLevel = safeLevel - 14;
  return baseXp + veryHardLevel * 1000 + veryHardLevel * veryHardLevel * 250;
}

function getLevelProgress(totalXp) {
  const safeTotalXp = Math.max(0, Number(totalXp) || 0);
  let level = 1;
  let remainingXp = safeTotalXp;
  let neededXp = xpForNextLevel(level);

  while (remainingXp >= neededXp) {
    remainingXp -= neededXp;
    level += 1;
    neededXp = xpForNextLevel(level);
  }

  return {
    level: Math.max(1, level),
    currentXp: Math.max(0, remainingXp),
    neededXp: Math.max(1, neededXp),
  };
}

function xpForLevelStart(targetLevel) {
  const safeTargetLevel = Math.max(1, Number(targetLevel) || 1);
  let totalXp = 0;

  for (let level = 1; level < safeTargetLevel; level += 1) {
    totalXp += xpForNextLevel(level);
  }

  return totalXp;
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString("fr-FR");
}

function formatVoiceTime(minutes) {
  if (minutes < 60) return `${minutes} min`;

  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;

  return remainingMinutes ? `${hours} h ${remainingMinutes} min` : `${hours} h`;
}

function getLevelPercent(currentXp, neededXp) {
  if (!neededXp) return 100;

  return Math.min(100, Math.max(0, Math.round((currentXp / neededXp) * 100)));
}

function buildProgressBar(currentXp, neededXp, size = LEVEL_BAR_SIZE) {
  const ratio = neededXp ? currentXp / neededXp : 1;
  const filled = Math.min(size, Math.max(0, Math.round(ratio * size)));

  return "▰".repeat(filled) + "▱".repeat(size - filled);
}

function getProgressTheme(percent) {
  if (percent >= 80) {
    return {
      color: LEVEL_COLORS.high,
      label: "Presque au niveau suivant",
    };
  }

  if (percent >= 45) {
    return {
      color: LEVEL_COLORS.mid,
      label: "Bonne progression",
    };
  }

  return {
    color: LEVEL_COLORS.low,
    label: "Progression en cours",
  };
}

function getRankLabel(index) {
  if (index === 0) return "🥇";
  if (index === 1) return "🥈";
  if (index === 2) return "🥉";

  return `#${index + 1}`;
}

function getSortedLevelEntries(guildLevels, getValue) {
  return Object.entries(guildLevels)
    .filter(([, levelInfo]) => getValue(levelInfo) > 0)
    .sort(([, a], [, b]) => getValue(b) - getValue(a));
}

function getUserRank(data, guildId, userId, getValue = levelInfo => levelInfo.xp || 0) {
  const shapedData = ensureDataShape(data);
  const guildLevels = shapedData.levels[guildId] || {};
  const sortedMembers = getSortedLevelEntries(guildLevels, getValue);
  const index = sortedMembers.findIndex(([rankedUserId]) => rankedUserId === userId);

  return {
    rank: index >= 0 ? index + 1 : null,
    total: sortedMembers.length,
  };
}

function formatRank(rankInfo) {
  if (!rankInfo?.rank) return "Non classé";

  return `#${rankInfo.rank}/${rankInfo.total}`;
}

function getMainXpSource(levelInfo) {
  const sources = [
    {
      label: "Messages",
      value: (levelInfo.messages || 0) * MESSAGE_XP,
    },
    {
      label: "Réactions",
      value: (levelInfo.reactions || 0) * REACTION_XP,
    },
    {
      label: "Vocal",
      value: (levelInfo.voiceTicks || 0) * VOICE_XP,
    },
    {
      label: "Événements",
      value: (levelInfo.events || 0) * EVENT_XP,
    },
  ].sort((a, b) => b.value - a.value);

  if (!sources[0]?.value) return "Aucune activité";

  return `${sources[0].label} (${formatNumber(sources[0].value)} XP)`;
}

function getNextStepText(xpToNextLevel) {
  if (xpToNextLevel <= 0) return "Le prochain niveau est prêt.";

  const messagesNeeded = Math.ceil(xpToNextLevel / MESSAGE_XP);
  const voiceTicksNeeded = Math.ceil(xpToNextLevel / VOICE_XP);

  if (xpToNextLevel <= REACTION_XP) return "Une réaction peut suffire.";
  if (xpToNextLevel <= MESSAGE_XP) return "Un message peut suffire.";
  if (xpToNextLevel <= VOICE_XP) {
    return "Une session vocale active ou un événement peut suffire.";
  }

  return `${messagesNeeded} messages ou ${voiceTicksNeeded} sessions vocales actives environ.`;
}

function buildDisabledButton(customId, label, style = ButtonStyle.Secondary) {
  return new ButtonBuilder()
    .setCustomId(customId)
    .setLabel(label.slice(0, 80))
    .setStyle(style)
    .setDisabled(true);
}

function buildLevelComponents(levelInfo, rankInfo = null) {
  const progress = getLevelProgress(levelInfo.xp);
  const xpToNextLevel = Math.max(0, progress.neededXp - progress.currentXp);

  return [
    new ActionRowBuilder().addComponents(
      buildDisabledButton(
        "level_badge_level",
        `Niveau ${progress.level}`,
        ButtonStyle.Primary
      ),
      buildDisabledButton("level_badge_rank", formatRank(rankInfo)),
      buildDisabledButton(
        "level_badge_xp",
        `${formatNumber(xpToNextLevel)} XP avant le prochain`,
        ButtonStyle.Success
      )
    ),
  ];
}

function buildLeaderboardComponents(categoryTitle, totalMembers, requesterRank) {
  const rankLabel = requesterRank >= 0 ? `Ta position #${requesterRank + 1}` : "Pas encore classé";

  return [
    new ActionRowBuilder().addComponents(
      buildDisabledButton("leaderboard_badge_category", categoryTitle, ButtonStyle.Primary),
      buildDisabledButton("leaderboard_badge_total", `${formatNumber(totalMembers)} membres`),
      buildDisabledButton("leaderboard_badge_rank", rankLabel, ButtonStyle.Success)
    ),
  ];
}

function buildMaintenanceComponents(maintenance) {
  const state = maintenance.enabled ? "active" : "inactive";
  const reason = maintenance.reason ? maintenance.reason : "Aucune raison";

  return [
    new ActionRowBuilder().addComponents(
      buildDisabledButton("maintenance_state", `Maintenance ${state}`, maintenance.enabled ? ButtonStyle.Danger : ButtonStyle.Success),
      buildDisabledButton("maintenance_reason", reason)
    ),
  ];
}

function buildLevelUpComponents(level) {
  return [
    new ActionRowBuilder().addComponents(
      buildDisabledButton("level_up_badge_level", `Niveau ${level}`, ButtonStyle.Success),
      buildDisabledButton("level_up_badge_next", `Objectif ${level + 1}`, ButtonStyle.Primary),
      buildDisabledButton(
        "level_up_badge_xp",
        `${formatNumber(xpForNextLevel(level))} XP requis`
      )
    ),
  ];
}

function formatLevelGains() {
  return [
    `Message: **+${MESSAGE_XP} XP**`,
    `Chat vocal: **+${VOICE_CHAT_MESSAGE_XP} XP / message**`,
    `Réaction: **+${REACTION_XP} XP**`,
    `Vocal actif: **+${VOICE_XP} XP / 30 min**`,
    `Événement: **+${EVENT_XP} XP**`,
  ].join("\n");
}

function buildLevelEmbed(user, levelInfo, member = null, rankInfo = null) {
  const progress = getLevelProgress(levelInfo.xp);
  const percent = getLevelPercent(progress.currentXp, progress.neededXp);
  const theme = getProgressTheme(percent);
  const xpToNextLevel = Math.max(0, progress.neededXp - progress.currentXp);
  const voiceMinutes = (levelInfo.voiceTicks || 0) * 30;
  const displayName = member?.displayName || user.username || user.tag;

  return new EmbedBuilder()
    .setColor(theme.color)
    .setAuthor({
      name: `Profil de progression - ${displayName}`,
      iconURL: user.displayAvatarURL({ size: 128 }),
    })
    .setThumbnail(user.displayAvatarURL({ size: 256 }))
    .setDescription(
      [
        `**Niveau ${progress.level}** → **Niveau ${progress.level + 1}**`,
        theme.label,
        "",
        `\`${buildProgressBar(progress.currentXp, progress.neededXp)}\` **${percent}%**`,
        `**${formatNumber(progress.currentXp)} / ${formatNumber(progress.neededXp)} XP** sur ce niveau`,
        `${formatNumber(xpToNextLevel)} XP avant le prochain palier`,
        "",
        `Objectif rapide: ${getNextStepText(xpToNextLevel)}`,
      ].join("\n")
    )
    .addFields(
      {
        name: "XP total",
        value: `${formatNumber(levelInfo.xp)} XP`,
        inline: true,
      },
      {
        name: "Messages",
        value: formatNumber(levelInfo.messages),
        inline: true,
      },
      {
        name: "Reactions",
        value: formatNumber(levelInfo.reactions),
        inline: true,
      },
      {
        name: "Vocal",
        value: formatVoiceTime(voiceMinutes),
        inline: true,
      },
      {
        name: "Evenements",
        value: formatNumber(levelInfo.events),
        inline: true,
      },
      {
        name: "Rang serveur",
        value: formatRank(rankInfo),
        inline: true,
      },
      {
        name: "Source principale",
        value: getMainXpSource(levelInfo),
        inline: true,
      },
      {
        name: "Gagner de l'XP",
        value: formatLevelGains(),
        inline: false,
      }
    )
    .setFooter({ text: "Le vocal compte seulement si le membre n'est pas mute." })
    .setTimestamp();
}

function getUserLevel(data, guildId, userId) {
  ensureDataShape(data);
  if (!data.levels[guildId]) data.levels[guildId] = {};
  if (!data.levels[guildId][userId]) {
    data.levels[guildId][userId] = {
      xp: 0,
      messages: 0,
      reactions: 0,
      events: 0,
      eventXpEvents: {},
      voiceTicks: 0,
    };
  }

  data.levels[guildId][userId].xp = Math.max(
    0,
    Number(data.levels[guildId][userId].xp) || 0
  );
  if (data.levels[guildId][userId].messages === undefined) {
    data.levels[guildId][userId].messages = 0;
  }
  if (data.levels[guildId][userId].reactions === undefined) {
    data.levels[guildId][userId].reactions = 0;
  }
  if (data.levels[guildId][userId].events === undefined) {
    data.levels[guildId][userId].events = 0;
  }
  if (!data.levels[guildId][userId].eventXpEvents) {
    data.levels[guildId][userId].eventXpEvents = {};
  }
  if (data.levels[guildId][userId].voiceTicks === undefined) {
    data.levels[guildId][userId].voiceTicks = 0;
  }

  return data.levels[guildId][userId];
}

function addUserXp(guildId, userId, amount, source) {
  const data = ensureDataShape(loadData());
  const levelInfo = getUserLevel(data, guildId, userId);
  const beforeLevel = getLevelProgress(levelInfo.xp).level;

  levelInfo.xp += amount;
  if (source === "message") levelInfo.messages += 1;
  if (source === "reaction") levelInfo.reactions += 1;
  if (source === "event") levelInfo.events += 1;
  if (source === "voice") levelInfo.voiceTicks += 1;

  const afterLevel = getLevelProgress(levelInfo.xp).level;
  saveData(data);

  return { levelInfo, beforeLevel, afterLevel };
}

async function awardScheduledEventXp(scheduledEvent, user) {
  if (user.bot || !scheduledEvent.channelId) return false;

  const guild = scheduledEvent.guild || client.guilds.cache.get(scheduledEvent.guildId);
  if (!guild) return false;

  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!member || member.voice.channelId !== scheduledEvent.channelId) return false;
  if (!canEarnXp(member)) return false;

  const data = ensureDataShape(loadData());
  const levelInfo = getUserLevel(data, guild.id, user.id);
  if (levelInfo.eventXpEvents[scheduledEvent.id]) return false;

  const beforeLevel = getLevelProgress(levelInfo.xp).level;
  levelInfo.xp += EVENT_XP;
  levelInfo.events += 1;
  levelInfo.eventXpEvents[scheduledEvent.id] = Date.now();
  const afterLevel = getLevelProgress(levelInfo.xp).level;
  saveData(data);

  if (afterLevel > beforeLevel) {
    await sendLevelUpMessage(guild, user, afterLevel);
  }

  return true;
}

function getLevelMessageLength(message) {
  return (message.content || "").trim().length;
}

async function getActiveScheduledEventForInteraction(interaction) {
  const events = await interaction.guild.scheduledEvents.fetch();
  const activeEvents = [...events.values()].filter(
    event => event.status === GuildScheduledEventStatus.Active
  );

  const voiceChannelId = interaction.member?.voice?.channelId;
  if (voiceChannelId) {
    const voiceEvent = activeEvents.find(event => event.channelId === voiceChannelId);
    if (voiceEvent) {
      return { scheduledEvent: voiceEvent, activeEvents };
    }
  }

  if (activeEvents.length === 1) {
    return { scheduledEvent: activeEvents[0], activeEvents };
  }

  return { scheduledEvent: null, activeEvents };
}

async function fetchAllScheduledEventSubscribers(scheduledEvent) {
  const subscribers = new Map();
  let after = null;

  while (true) {
    const options = { limit: 100, withMember: false };
    if (after) options.after = after;

    const batch = await scheduledEvent.fetchSubscribers(options);
    if (!batch.size) break;

    for (const [userId, subscriber] of batch) {
      if (!subscriber.user.bot) {
        subscribers.set(userId, subscriber.user);
      }
    }

    const nextAfter = batch.lastKey();
    if (batch.size < 100 || !nextAfter || nextAfter === after) break;
    after = nextAfter;
  }

  return [...subscribers.values()];
}

function buildMentionChunks(users) {
  const chunks = [];
  let currentUsers = [];
  let currentMentions = [];
  let currentLength = 0;

  for (const user of users) {
    const mention = `<@${user.id}>`;
    const nextLength = currentLength + mention.length + (currentMentions.length ? 1 : 0);

    if (currentUsers.length >= 90 || nextLength > 1600) {
      chunks.push({ users: currentUsers, mentions: currentMentions.join(" ") });
      currentUsers = [];
      currentMentions = [];
      currentLength = 0;
    }

    currentUsers.push(user);
    currentMentions.push(mention);
    currentLength += mention.length + (currentMentions.length > 1 ? 1 : 0);
  }

  if (currentUsers.length) {
    chunks.push({ users: currentUsers, mentions: currentMentions.join(" ") });
  }

  return chunks;
}

async function sendLevelUpMessage(guild, user, level) {
  const channel = guild.channels.cache.get(LEVEL_UP_CHANNEL_ID);
  if (!channel?.isTextBased?.()) return;

  const embed = new EmbedBuilder()
    .setColor(LEVEL_COLORS.gold)
    .setAuthor({
      name: "Niveau supérieur débloqué",
      iconURL: user.displayAvatarURL({ size: 128 }),
    })
    .setThumbnail(user.displayAvatarURL({ size: 256 }))
    .setDescription(
      [
        `${user} passe niveau **${level}**.`,
        "",
        `Objectif suivant: **niveau ${level + 1}**`,
        `Il faudra **${formatNumber(xpForNextLevel(level))} XP** pour franchir la prochaine étape.`,
      ].join("\n")
    )
    .addFields({
      name: "Gagner plus d'XP",
      value: formatLevelGains(),
    })
    .setTimestamp();

  await channel
    .send({
      content: `${user}`,
      embeds: [embed],
      components: buildLevelUpComponents(level),
    })
    .catch(error => console.warn("Impossible d'envoyer le message de niveau:", error));
}

function parseLevelUpMessage(message) {
  const userId =
    message.mentions.users.first()?.id ||
    `${message.content || ""}`.match(/<@!?(\d{17,20})>/)?.[1];
  if (!userId) return null;

  const embedText = message.embeds
    .map(embed =>
      [
        embed.title,
        embed.description,
        embed.author?.name,
        ...(embed.fields || []).flatMap(field => [field.name, field.value]),
      ]
        .filter(Boolean)
        .join("\n")
    )
    .join("\n");
  const text = `${message.content || ""}\n${embedText}`;
  const patterns = [
    /atteint\s+le\s+\*{0,2}niveau\s+(\d+)\*{0,2}/i,
    /passe\s+(?:au\s+)?niveau\s+\*{0,2}(\d+)\*{0,2}/i,
    /niveau\s+superieur.*?niveau\s+\*{0,2}(\d+)\*{0,2}/i,
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) {
      const level = Math.max(1, Number(match[1]) || 1);
      return { userId, level };
    }
  }

  return null;
}

async function fetchAllChannelMessages(channel, limit = 5000) {
  const messages = [];
  let before;

  while (messages.length < limit) {
    const batch = await channel.messages
      .fetch({ limit: 100, before })
      .catch(error => {
        console.warn("Impossible de lire les anciens messages de niveau:", error);
        return null;
      });

    if (!batch?.size) break;
    const recentMessages = [...batch.values()].filter(
      message => message.createdTimestamp >= LEVEL_RESTORE_FROM_DATE
    );
    messages.push(...recentMessages);

    if (recentMessages.length < batch.size) break;

    before = batch.last()?.id;
    if (batch.size < 100 || !before) break;
  }

  return messages;
}

async function restoreLevelsFromLevelUpChannel(guild, force = false) {
  const data = ensureDataShape(loadData());
  const restoreKey = `${guild.id}:${LEVEL_UP_CHANNEL_ID}`;
  if (!force && data.settings.levelRestore[restoreKey]) return false;

  const channel =
    guild.channels.cache.get(LEVEL_UP_CHANNEL_ID) ||
    await guild.channels.fetch(LEVEL_UP_CHANNEL_ID).catch(() => null);
  if (!channel?.isTextBased?.()) return false;

  const messages = await fetchAllChannelMessages(channel);
  const restoredLevels = new Map();

  for (const message of messages) {
    const parsed = parseLevelUpMessage(message);
    if (!parsed) continue;

    const previousLevel = restoredLevels.get(parsed.userId) || 1;
    if (parsed.level > previousLevel) {
      restoredLevels.set(parsed.userId, parsed.level);
    }
  }

  let restored = 0;
  for (const [userId, level] of restoredLevels) {
    const levelInfo = getUserLevel(data, guild.id, userId);
    const restoredXp = xpForLevelStart(level);

    if ((levelInfo.xp || 0) < restoredXp) {
      levelInfo.xp = restoredXp;
      restored += 1;
    }
  }

  data.settings.levelRestore[restoreKey] = {
    restoredAt: Date.now(),
    fromDate: LEVEL_RESTORE_FROM_DATE,
    scannedMessages: messages.length,
    restoredUsers: restored,
  };
  saveData(data);
  console.log(
    `Restauration niveaux depuis le ${new Date(LEVEL_RESTORE_FROM_DATE).toLocaleDateString("fr-FR")}: ${restored} utilisateur(s), ${messages.length} message(s) lus.`
  );

  return true;
}

function canEarnXp(member) {
  if (!member) return false;
  if (!member.voice.channelId) return true;

  return !member.voice.selfMute && !member.voice.serverMute;
}

function getMessageXpAmount(message) {
  const voiceChannelId = message.member?.voice?.channelId;
  if (voiceChannelId && voiceChannelId === message.channelId) {
    return VOICE_CHAT_MESSAGE_XP;
  }

  return MESSAGE_XP;
}

function markManagedChannel(channel, extras = {}) {
  const data = ensureDataShape(loadData());
  const existing = data.channels[channel.id] || {};

  data.channels[channel.id] = {
    ...existing,
    ...extras,
    managed: true,
    createdAt: existing.createdAt || Date.now(),
    oldParent:
      existing.oldParent !== undefined ? existing.oldParent : channel.parentId || null,
  };

  saveData(data);
}

async function createFormWaitingChannel(guild, user, staffUser, requestInfo = null) {
  const name = `${FORM_CHANNEL_PREFIX}${user.username.toLowerCase()}`;
  const archiveCategory = ARCHIVE_CATEGORY_ID
    ? guild.channels.cache.get(ARCHIVE_CATEGORY_ID)
    : null;

  const channel = await guild.channels.create({
    name,
    type: ChannelType.GuildText,
    parent: archiveCategory?.id,
    permissionOverwrites: [
      {
        id: guild.id,
        deny: [PermissionsBitField.Flags.ViewChannel],
      },
      {
        id: user.id,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.SendMessages,
        ],
      },
      {
        id: FORM_ACCESS_ROLE_ID,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.SendMessages,
        ],
      },
      {
        id: staffUser.id,
        allow: [
          PermissionsBitField.Flags.ViewChannel,
          PermissionsBitField.Flags.SendMessages,
        ],
      },
    ],
  });

  markManagedChannel(channel, {
    formUserId: user.id,
    psyRequest: requestInfo,
  });
  await channel.send({
    content: [
      `Salon de confirmation pour ${user}`,
      requestInfo?.date ? `Date demandee: **${requestInfo.date}**` : null,
      requestInfo?.psy
        ? `Psychologue demande: **${requestInfo.psy}**${requestInfo.psyId ? ` (<@${requestInfo.psyId}>)` : ""}`
        : null,
      requestInfo?.reason ? `Raison: ${requestInfo.reason}` : null,
    ].filter(Boolean).join("\n"),
    components: buildFormButtons(channel.id, user.id),
  });

  return channel;
}

function isManagedFormChannel(channel) {
  const data = ensureDataShape(loadData());
  return Boolean(
    data.channels[channel.id]?.managed ||
      channel.name?.startsWith(FORM_CHANNEL_PREFIX)
  );
}

function extractUserId(value) {
  const match = `${value || ""}`.match(/\d{17,20}/);
  return match ? match[0] : null;
}

function parseAppointmentTimestamp(date, heure) {
  const dateValue = `${date || ""}`.trim();
  const timeValue = `${heure || ""}`.trim();
  const timeMatch = timeValue.match(/^(\d{1,2})(?:[:hH](\d{2})|[hH])?$/);
  if (!timeMatch) return null;

  let year;
  let month;
  let day;
  const frenchDate = dateValue.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
  const frenchShortDate = dateValue.match(/^(\d{1,2})[\/-](\d{1,2})$/);
  const isoDate = dateValue.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);

  if (frenchDate) {
    day = Number(frenchDate[1]);
    month = Number(frenchDate[2]);
    year = Number(frenchDate[3]);
  } else if (frenchShortDate) {
    day = Number(frenchShortDate[1]);
    month = Number(frenchShortDate[2]);
    year = new Date().getFullYear();
  } else if (isoDate) {
    year = Number(isoDate[1]);
    month = Number(isoDate[2]);
    day = Number(isoDate[3]);
  } else {
    return null;
  }

  const hours = Number(timeMatch[1]);
  const minutes = Number(timeMatch[2] || 0);
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hours < 0 ||
    hours > 23 ||
    minutes < 0 ||
    minutes > 59
  ) {
    return null;
  }

  const timestamp = new Date(year, month - 1, day, hours, minutes).getTime();

  return Number.isNaN(timestamp) ? null : timestamp;
}

function formatAppointmentText(appointment) {
  const psyText = appointment.psyId ? `<@${appointment.psyId}>` : appointment.psyName;
  return `${appointment.date} a ${appointment.heure} avec ${psyText}`;
}

function getPsyUserId(psyName) {
  return PSY_USER_IDS[`${psyName || ""}`.trim().toLowerCase()] || null;
}

function buildFormButtons(channelId, userId) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`form_accept:${channelId}:${userId}`)
        .setLabel("Valider le rendez-vous")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`form_finish:${channelId}`)
        .setLabel("Clore le salon")
        .setStyle(ButtonStyle.Secondary),
      new ButtonBuilder()
        .setCustomId(`form_restore:${channelId}`)
        .setLabel("Restaurer l'acces")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`form_reminder:${channelId}`)
        .setLabel("Envoyer un rappel")
        .setStyle(ButtonStyle.Secondary)
    ),
  ];
}

function buildAcceptFormModal(channelId, userId) {
  return new ModalBuilder()
    .setCustomId(`form_accept_modal:${channelId}:${userId}`)
    .setTitle("Validation du rendez-vous")
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("date")
          .setLabel("Date du rendez-vous")
          .setPlaceholder("ex: 25/05/2026")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("heure")
          .setLabel("Heure du rendez-vous")
          .setPlaceholder("ex: 14:30")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("psy")
          .setLabel("Psychologue")
          .setPlaceholder("Mention, ID ou nom")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
      )
    );
}

function buildPsyFormButton() {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("psy_form_open")
        .setLabel("Faire une demande")
        .setStyle(ButtonStyle.Success)
    ),
  ];
}

function buildPsyRequestButtons(userId) {
  return [
    new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`psy_request_validate:${userId}`)
        .setLabel("Valider")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId(`psy_request_wait:${userId}`)
        .setLabel("Mettre en attente")
        .setStyle(ButtonStyle.Primary),
      new ButtonBuilder()
        .setCustomId(`psy_request_refuse:${userId}`)
        .setLabel("Refuser")
        .setStyle(ButtonStyle.Danger)
    ),
  ];
}

function buildPsyRequestStatusButtons(status) {
  const styleByStatus = {
    validate: ButtonStyle.Success,
    wait: ButtonStyle.Primary,
    refuse: ButtonStyle.Danger,
  };
  const labelByStatus = {
    validate: "Demande validee",
    wait: "Demande mise en attente",
    refuse: "Demande refusee",
  };

  return [
    new ActionRowBuilder().addComponents(
      buildDisabledButton(
        `psy_request_status_${status}`,
        labelByStatus[status] || "Demande traitee",
        styleByStatus[status] || ButtonStyle.Secondary
      )
    ),
  ];
}

function buildPsyFormModal() {
  return new ModalBuilder()
    .setCustomId("psy_form_modal")
    .setTitle("Demande psy")
    .addComponents(
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("pseudo")
          .setLabel("Pseudo")
          .setPlaceholder("Ton pseudo")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("date")
          .setLabel("Date")
          .setPlaceholder("ex: 25/05/2026")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("psy")
          .setLabel("Psychologue")
          .setPlaceholder("Hedi ou Charlotte")
          .setStyle(TextInputStyle.Short)
          .setRequired(true)
      ),
      new ActionRowBuilder().addComponents(
        new TextInputBuilder()
          .setCustomId("raison")
          .setLabel("Raison")
          .setPlaceholder("Explique la raison de la demande")
          .setStyle(TextInputStyle.Paragraph)
          .setRequired(true)
      )
    );
}

function getFormStatus(channelInfo, appointment) {
  if (channelInfo?.deleteAt) return "Termine / archive";
  if (appointment) return "Rendez-vous accepte";
  return "En attente";
}

function formatAppointmentLine(appointment) {
  if (!appointment) return "Aucun rendez-vous enregistre";

  const dateText = appointment.timestamp
    ? `<t:${Math.floor(appointment.timestamp / 1000)}:f>`
    : `${appointment.date} ${appointment.heure}`;
  const reminderText = appointment.reminded
    ? "rappel envoye"
    : appointment.remindAt
      ? `rappel <t:${Math.floor(appointment.remindAt / 1000)}:R>`
      : "rappel non programme";

  return `${dateText} avec ${appointment.psyId ? `<@${appointment.psyId}>` : appointment.psyName} (${reminderText})`;
}

async function buildFormListEmbed(guild) {
  const data = ensureDataShape(loadData());
  const formEntries = Object.entries(data.channels)
    .filter(([, info]) => info?.managed)
    .sort(([, a], [, b]) => (b.deleteAt || b.createdAt || 0) - (a.deleteAt || a.createdAt || 0));

  const embed = new EmbedBuilder()
    .setColor(LEVEL_COLORS.primary)
    .setTitle("Suivi des formulaires")
    .setTimestamp();

  if (!formEntries.length) {
    return embed.setDescription("Aucun formulaire n'est suivi pour le moment.");
  }

  const visibleEntries = formEntries.slice(0, 20);
  const fields = await Promise.all(visibleEntries.map(async ([channelId, info]) => {
    const channel = guild.channels.cache.get(channelId) || await guild.channels.fetch(channelId).catch(() => null);
    const appointment = data.appointments[channelId];
    const userText = info.formUserId ? `<@${info.formUserId}>` : "Utilisateur inconnu";
    const channelText = channel ? `${channel}` : `Salon supprime (${channelId})`;

    return {
      name: `${getFormStatus(info, appointment)} - ${channelText}`,
      value: [
        `Membre concerne: ${userText}`,
        `Rendez-vous: ${formatAppointmentLine(appointment)}`,
        info.deleteAt ? `Suppression: <t:${Math.floor(info.deleteAt / 1000)}:R>` : null,
      ].filter(Boolean).join("\n"),
      inline: false,
    };
  }));

  embed
    .setDescription(
      formEntries.length > visibleEntries.length
        ? `${visibleEntries.length}/${formEntries.length} formulaires affiches.`
        : `${formEntries.length} formulaire${formEntries.length > 1 ? "s" : ""} actuellement suivi${formEntries.length > 1 ? "s" : ""}.`
    )
    .addFields(fields);

  return embed;
}

function getLocalDateKey(timestamp = Date.now()) {
  const date = new Date(timestamp);
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");

  return `${year}-${month}-${day}`;
}

function isToday(timestamp) {
  return Boolean(timestamp && getLocalDateKey(timestamp) === getLocalDateKey());
}

function isTomorrow(timestamp) {
  if (!timestamp) return false;

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);

  return getLocalDateKey(timestamp) === getLocalDateKey(tomorrow.getTime());
}

function buildAppointmentDayEmbed(guild, title, predicate) {
  const data = ensureDataShape(loadData());
  const appointments = Object.values(data.appointments)
    .filter(appointment => appointment.guildId === guild.id && predicate(appointment.timestamp))
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));

  const embed = new EmbedBuilder()
    .setColor(LEVEL_COLORS.primary)
    .setTitle(title)
    .setTimestamp();

  if (!appointments.length) {
    return embed.setDescription("Aucun rendez-vous trouve pour cette periode.");
  }

  return embed
    .setDescription(`${appointments.length} rendez-vous trouve${appointments.length > 1 ? "s" : ""}.`)
    .addFields({
      name: "Planning",
      value: appointments
        .slice(0, 20)
        .map(appointment => {
          const psyText = appointment.psyId ? `<@${appointment.psyId}>` : appointment.psyName;
          const reminderText = appointment.reminded ? "rappel envoye" : "rappel en attente";
          return `<t:${Math.floor(appointment.timestamp / 1000)}:t> - <@${appointment.userId}> avec ${psyText} (${reminderText})`;
        })
        .join("\n"),
      inline: false,
    });
}

function buildDailySummaryEmbed(guild, data) {
  const shapedData = ensureDataShape(data);
  const appointments = Object.values(shapedData.appointments);
  const channels = Object.values(shapedData.channels);
  const guildLevels = shapedData.levels[guild.id] || {};
  const createdToday = channels.filter(info => isToday(info.createdAt)).length;
  const acceptedToday = appointments.filter(appointment => isToday(appointment.acceptedAt)).length;
  const remindersToday = appointments.filter(appointment => appointment.reminded && isToday(appointment.remindAt)).length;
  const appointmentsTomorrow = appointments
    .filter(appointment => isTomorrow(appointment.timestamp))
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
  const topXp = getSortedLevelEntries(guildLevels, levelInfo => levelInfo.xp || 0).slice(0, 5);

  const embed = new EmbedBuilder()
    .setColor(LEVEL_COLORS.primary)
    .setTitle(`Resume quotidien - ${guild.name}`)
    .addFields(
      {
        name: "Formulaires",
        value: [
          `Crees aujourd'hui: ${formatNumber(createdToday)}`,
          `Acceptes aujourd'hui: ${formatNumber(acceptedToday)}`,
          `Total suivis: ${formatNumber(channels.filter(info => info.managed).length)}`,
        ].join("\n"),
        inline: true,
      },
      {
        name: "Rappels et rendez-vous",
        value: [
          `Envoyes aujourd'hui: ${formatNumber(remindersToday)}`,
          `Rendez-vous demain: ${formatNumber(appointmentsTomorrow.length)}`,
        ].join("\n"),
        inline: true,
      }
    )
    .setTimestamp();

  embed.addFields({
    name: "Rendez-vous demain",
    value: appointmentsTomorrow.length
      ? appointmentsTomorrow
          .slice(0, 10)
          .map(appointment => `<@${appointment.userId}> - <t:${Math.floor(appointment.timestamp / 1000)}:t> avec ${appointment.psyId ? `<@${appointment.psyId}>` : appointment.psyName}`)
          .join("\n")
      : "Aucun rendez-vous demain.",
    inline: false,
  });

  embed.addFields({
    name: "Top XP",
    value: topXp.length
      ? topXp
          .map(([userId, levelInfo], index) => `${index + 1}. <@${userId}> - ${formatNumber(levelInfo.xp)} XP`)
          .join("\n")
      : "Aucune donnee XP.",
    inline: false,
  });

  return embed;
}

async function sendDailySummary(guild, force = false) {
  const data = ensureDataShape(loadData());
  const key = `${guild.id}:${getLocalDateKey()}`;
  if (!force && data.dailySummary[key]) return false;

  const logUser = await client.users.fetch(COMMAND_LOG_USER_ID).catch(() => null);
  if (!logUser) return false;

  await logUser.send({ embeds: [buildDailySummaryEmbed(guild, data)] }).catch(() => null);
  if (!force) {
    data.dailySummary[key] = Date.now();
    saveData(data);
  }
  return true;
}

function saveAppointment(channel, userId, date, heure, psyInput, psyId = null) {
  const data = ensureDataShape(loadData());
  const timestamp = parseAppointmentTimestamp(date, heure);
  const remindAt = timestamp ? Math.max(Date.now(), timestamp - APPOINTMENT_REMINDER_BEFORE_MS) : null;
  const existing = data.channels[channel.id] || {};

  data.channels[channel.id] = {
    ...existing,
    managed: true,
    formUserId: existing.formUserId || userId,
    oldParent:
      existing.oldParent !== undefined ? existing.oldParent : channel.parentId || null,
  };
  data.appointments[channel.id] = {
    guildId: channel.guild.id,
    channelId: channel.id,
    userId,
    date,
    heure,
    psyName: psyInput,
    psyId,
    timestamp,
    remindAt,
    reminded: false,
    acceptedAt: Date.now(),
  };

  saveData(data);
  return data.appointments[channel.id];
}

async function sendAppointmentReminder(appointment, manual = false) {
  const user = await client.users.fetch(appointment.userId).catch(() => null);
  if (!user) return false;

  const prefix = manual ? "Rappel de rendez-vous" : "Rappel automatique de rendez-vous";
  await user
    .send(`${prefix}: ton rendez-vous est prevu le ${formatAppointmentText(appointment)}.`)
    .catch(() => null);

  return true;
}

async function finishFormChannel(channel, deleteAfterMs = 24 * 60 * 60 * 1000) {
  const cat = channel.guild.channels.cache.get(TERMINATED_CATEGORY_ID);
  if (cat) {
    await channel.setParent(cat.id).catch(() => {});
  }

  await archiveChannel(channel, deleteAfterMs);
}

async function restoreFormChannel(channel) {
  const data = ensureDataShape(loadData());
  const info = data.channels[channel.id];

  if (!info) return false;

  delete data.channels[channel.id];
  saveData(data);

  if (info.oldParent) {
    await channel.setParent(info.oldParent).catch(() => {});
  }

  if (info.formUserId) {
    await channel.permissionOverwrites
      .edit(info.formUserId, {
        ViewChannel: true,
        SendMessages: true,
      })
      .catch(() => {});
  }

  return true;
}

/* =========================
   ARCHIVE SYSTEM
========================= */
async function archiveChannel(channel, deleteAfterMs = 7 * 24 * 60 * 60 * 1000) {
  const data = loadData();
  const existing = data.channels[channel.id] || {};

  data.channels[channel.id] = {
    ...existing,
    managed: true,
    deleteAt: Date.now() + deleteAfterMs,
    oldParent:
      existing.oldParent !== undefined ? existing.oldParent : channel.parentId || null,
  };

  saveData(data);

  if (ARCHIVE_CATEGORY_ID) {
    const cat = channel.guild.channels.cache.get(ARCHIVE_CATEGORY_ID);
    if (cat) await channel.setParent(cat.id).catch(() => {});
  }
}

async function safeReply(interaction, payload) {
  try {
    if (interaction.deferred || interaction.replied) {
      return await interaction.followUp(payload);
    }

    return await interaction.reply(payload);
  } catch (error) {
    if (error?.code === 40060) {
      console.warn("Interaction déjà prise en charge, réponse ignorée.");
      return null;
    }

    throw error;
  }
}

function formatCommandOptions(options) {
  const lines = [];

  for (const option of options) {
    if (option.options?.length) {
      lines.push(`${option.name}:`);
      for (const subOption of option.options) {
        lines.push(`- ${subOption.name}: ${subOption.value ?? subOption.user?.tag ?? subOption.channel?.name ?? "vide"}`);
      }
      continue;
    }

    lines.push(`${option.name}: ${option.value ?? option.user?.tag ?? option.channel?.name ?? "vide"}`);
  }

  return lines.length ? lines.join("\n") : "Aucune option";
}

async function sendCommandLog(interaction) {
  const command =
    `/${interaction.commandName}` +
    (interaction.options.getSubcommand(false)
      ? ` ${interaction.options.getSubcommand(false)}`
      : "");
  const logLines = [
    "Commande utilisee",
    `Date : ${new Date().toLocaleString("fr-FR")}`,
    `Commande : ${command}`,
    `Utilisateur : ${interaction.user.tag} (${interaction.user.id})`,
    `Serveur : ${interaction.guild?.name || "MP"} (${interaction.guildId || "aucun"})`,
    `Salon : ${interaction.channel?.name || "inconnu"} (${interaction.channelId || "aucun"})`,
    "Options :",
    formatCommandOptions(interaction.options.data),
  ];

  console.log(["", "===== COMMANDE DISCORD =====", ...logLines, "============================"].join("\n"));

  const logUser = await client.users.fetch(COMMAND_LOG_USER_ID).catch(() => null);
  if (!logUser) return;

  await logUser
    .send(
      [
        "📋 Commande utilisée",
        `Commande : ${command}`,
        `Utilisateur : ${interaction.user.tag} (${interaction.user.id})`,
        `Serveur : ${interaction.guild?.name || "MP"} (${interaction.guildId || "aucun"})`,
        `Salon : ${interaction.channel?.name || "inconnu"} (${interaction.channelId || "aucun"})`,
        "Options :",
        formatCommandOptions(interaction.options.data),
      ].join("\n")
    )
    .catch(error => console.warn("Impossible d'envoyer le log de commande:", error));
}

function canUseStaffCommands(interaction) {
  if (!interaction.inGuild()) return false;
  if (!ALLOWED_ROLE_IDS.length) return true;

  const memberRoles = interaction.member?.roles?.cache;
  if (!memberRoles) return false;

  return ALLOWED_ROLE_IDS.some(roleId => memberRoles.has(roleId));
}

function canUseAdminCommands(interaction) {
  if (!interaction.inGuild()) return false;
  return interaction.memberPermissions?.has(PermissionsBitField.Flags.Administrator);
}

/* =========================
   AUTO DELETE LOOP
========================= */
setInterval(async () => {
  const data = loadData();
  const now = Date.now();

  for (const id in data.channels) {
    if (now >= data.channels[id].deleteAt) {
      const ch = client.channels.cache.get(id);
      if (ch) await ch.delete().catch(() => {});
      delete data.channels[id];
    }
  }

  saveData(data);
}, 60 * 60 * 1000);

setInterval(async () => {
  const data = ensureDataShape(loadData());
  const now = Date.now();
  let changed = false;

  for (const appointment of Object.values(data.appointments)) {
    if (!appointment.remindAt || appointment.reminded || now < appointment.remindAt) {
      continue;
    }

    await sendAppointmentReminder(appointment);
    appointment.reminded = true;
    changed = true;

    const channel = client.channels.cache.get(appointment.channelId);
    if (channel?.isTextBased?.()) {
      await channel
        .send(`Rappel automatique envoye pour <@${appointment.userId}>.`)
        .catch(() => {});
    }
  }

  if (changed) saveData(data);
}, 60 * 1000);

setInterval(async () => {
  const now = new Date();
  if (now.getHours() !== DAILY_SUMMARY_HOUR) return;

  for (const guild of client.guilds.cache.values()) {
    await sendDailySummary(guild);
  }
}, 60 * 60 * 1000);

setInterval(async () => {
  const data = ensureDataShape(loadData());
  const announcements = [];

  for (const guild of client.guilds.cache.values()) {
    for (const channel of guild.channels.cache.values()) {
      if (!channel.isVoiceBased()) continue;
      const humanMembers = channel.members.filter(member => !member.user.bot);
      if (humanMembers.size < 2) continue;

      for (const member of humanMembers.values()) {
        if (!canEarnXp(member)) continue;

        const levelInfo = getUserLevel(data, guild.id, member.id);
        const beforeLevel = getLevelProgress(levelInfo.xp).level;
        levelInfo.xp += VOICE_XP;
        levelInfo.voiceTicks += 1;
        const afterLevel = getLevelProgress(levelInfo.xp).level;

        if (afterLevel > beforeLevel) {
          announcements.push({
            guild,
            user: member.user,
            level: afterLevel,
          });
        }
      }
    }
  }

  saveData(data);

  for (const announcement of announcements) {
    await sendLevelUpMessage(
      announcement.guild,
      announcement.user,
      announcement.level
    );
  }
}, VOICE_XP_INTERVAL_MS);

/* =========================
   COMMANDES
========================= */
const commands = [
  new SlashCommandBuilder()
    .setName("formulaire")
    .setDescription("Système formulaire")
    .addSubcommand(s =>
      s
        .setName("accepter")
        .setDescription("Valider formulaire")
        .addUserOption(o =>
          o
            .setName("user")
            .setDescription("Utilisateur concerne")
            .setRequired(true)
        )
        .addStringOption(o =>
          o
            .setName("date")
            .setDescription("Date du rendez-vous")
            .setRequired(true)
        )
        .addStringOption(o =>
          o
            .setName("heure")
            .setDescription("Heure du rendez-vous")
            .setRequired(true)
        )
        .addUserOption(o =>
          o
            .setName("psy")
            .setDescription("Nom du psy")
            .setRequired(true)
        )
    )
    .addSubcommand(s =>
      s
        .setName("attendre")
        .setDescription("Créer salon privé")
        .addUserOption(o =>
          o
            .setName("user")
            .setDescription("Utilisateur concerne")
            .setRequired(true)
        )
    )
    .addSubcommand(s =>
      s.setName("liste").setDescription("Afficher les formulaires suivis")
    )
    .addSubcommand(s =>
      s.setName("terminer").setDescription("Terminer formulaire")
    )
    .addSubcommand(s =>
      s.setName("restaure").setDescription("Annule suppression + restore")
    ),
  new SlashCommandBuilder()
    .setName("signaler")
    .setDescription("Signaler une information")
    .addSubcommand(s =>
      s
        .setName("absence")
        .setDescription("Signaler une absence")
        .addStringOption(o =>
          o
            .setName("raison")
            .setDescription("Raison de l'absence")
            .setRequired(false)
        )
    ),
  new SlashCommandBuilder()
    .setName("déplacé")
    .setDescription("Déplacer tout le monde de ton vocal vers un autre salon")
    .addChannelOption(o =>
      o
        .setName("salon")
        .setDescription("Salon vocal de destination")
        .addChannelTypes(ChannelType.GuildVoice)
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName("niveau")
    .setDescription("Voir le niveau, l'XP et la progression")
    .addUserOption(o =>
      o
        .setName("user")
        .setDescription("Membre à consulter")
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName("setniveau")
    .setDescription("Definir le niveau d'un membre")
    .addUserOption(o =>
      o
        .setName("user")
        .setDescription("Membre à modifier")
        .setRequired(true)
    )
    .addIntegerOption(o =>
      o
        .setName("niveau")
        .setDescription("Nouveau niveau")
        .setMinValue(1)
        .setRequired(true)
    ),
  new SlashCommandBuilder()
    .setName("restaurer-niveaux")
    .setDescription("Restaurer les niveaux depuis le salon des annonces de niveau"),
  new SlashCommandBuilder()
    .setName("classement")
    .setDescription("Voir le top des membres")
    .addStringOption(o =>
      o
        .setName("categorie")
        .setDescription("Categorie du classement")
        .addChoices(
          { name: "XP total", value: "xp" },
          { name: "Messages", value: "messages" },
          { name: "Réactions", value: "reactions" },
          { name: "Vocal", value: "voice" },
          { name: "Événements", value: "events" }
        )
        .setRequired(false)
    ),
  new SlashCommandBuilder()
    .setName("mentioner")
    .setDescription("Mentionner des membres lies aux evenements")
    .addSubcommand(s =>
      s
        .setName("membres-interesses")
        .setDescription("Mentionner les membres interesses par l'evenement actif")
    ),
  new SlashCommandBuilder()
    .setName("maintenance")
    .setDescription("Gerer le mode maintenance")
    .addSubcommand(s =>
      s
        .setName("on")
        .setDescription("Activer la maintenance")
        .addStringOption(o =>
          o
            .setName("raison")
            .setDescription("Raison affichee aux membres")
            .setRequired(false)
        )
    )
    .addSubcommand(s =>
      s.setName("off").setDescription("Desactiver la maintenance")
    )
    .addSubcommand(s =>
      s.setName("status").setDescription("Voir l'etat de la maintenance")
    ),
  new SlashCommandBuilder()
    .setName("rdv")
    .setDescription("Gerer les rendez-vous")
    .addSubcommand(s =>
      s
        .setName("fait")
        .setDescription("Envoyer un compte rendu de rendez-vous")
        .addUserOption(o =>
          o
            .setName("user")
            .setDescription("Personne qui recoit le compte rendu")
            .setRequired(true)
        )
        .addStringOption(o =>
          o
            .setName("compte_rendu")
            .setDescription("Texte du compte rendu")
            .setMaxLength(1800)
            .setRequired(true)
        )
    )
    .addSubcommand(s =>
      s.setName("aujourdhui").setDescription("Afficher les rendez-vous du jour")
    ),
  new SlashCommandBuilder()
    .setName("afficher")
    .setDescription("Afficher des messages interactifs")
    .addSubcommand(s =>
      s
        .setName("psy")
        .setDescription("Afficher le formulaire psy")
    ),
  new SlashCommandBuilder()
    .setName("help")
    .setDescription("Afficher l'aide des commandes"),
].map(c => c.toJSON());

/* =========================
   REGISTER
========================= */
const rest = new REST({ version: "10" }).setToken(TOKEN);

async function register() {
  console.log("🔄 Sync commandes...");
  const applicationId = client.application?.id || client.user?.id || CLIENT_ID;
  if (!applicationId) {
    console.error("Impossible de trouver l'ID application du bot pour synchroniser les commandes.");
    return;
  }

  if (CLIENT_ID && CLIENT_ID !== applicationId) {
    console.warn(
      `DISCORD_CLIENT_ID (${CLIENT_ID}) ne correspond pas a l'application connectee (${applicationId}). Utilisation automatique de ${applicationId}.`
    );
  }

  const joinedGuilds = await client.guilds.fetch();
  const guildIds = new Set([...GUILD_IDS, ...joinedGuilds.map(guild => guild.id)]);

  for (const guildId of guildIds) {
    try {
      await rest.put(
        Routes.applicationGuildCommands(applicationId, guildId),
        { body: commands }
      );
      console.log(`✅ Commandes synchronisées pour ${guildId}`);
    } catch (error) {
      console.error(`❌ Échec sync commandes pour ${guildId}:`, error);
    }
  }
  console.log("✅ Sync terminée");
}

/* =========================
   READY
========================= */
client.once("clientReady", async () => {
  try {
    console.log(`🤖 Connecté : ${client.user.tag}`);
    await register();
    for (const guild of client.guilds.cache.values()) {
      await restoreLevelsFromLevelUpChannel(guild);
    }
  } catch (error) {
    console.error("Erreur pendant le démarrage:", error);
  }
});

client.on("messageCreate", async message => {
  if (!message.guild || message.author.bot) return;
  archiveUserMessage(message);
  if (!canEarnXp(message.member)) return;
  if (getLevelMessageLength(message) < MIN_LEVEL_MESSAGE_LENGTH) return;

  const cooldownKey = `${message.guild.id}:${message.author.id}`;
  const now = Date.now();
  const lastMessageXp = messageXpCooldowns.get(cooldownKey) || 0;
  if (now - lastMessageXp < MESSAGE_XP_COOLDOWN_MS) return;
  messageXpCooldowns.set(cooldownKey, now);
  const xpAmount = getMessageXpAmount(message);

  const result = addUserXp(
    message.guild.id,
    message.author.id,
    xpAmount,
    "message"
  );

  if (result.afterLevel > result.beforeLevel) {
    await sendLevelUpMessage(message.guild, message.author, result.afterLevel);
  }
});

client.on("messageReactionAdd", async (reaction, user) => {
  if (user.bot) return;

  if (reaction.partial) {
    await reaction.fetch().catch(() => null);
  }

  const guild = reaction.message?.guild;
  if (!guild) return;

  const member = await guild.members.fetch(user.id).catch(() => null);
  if (!canEarnXp(member)) return;

  const result = addUserXp(guild.id, user.id, REACTION_XP, "reaction");

  if (result.afterLevel > result.beforeLevel) {
    await sendLevelUpMessage(guild, user, result.afterLevel);
  }
});

client.on("guildScheduledEventUserAdd", async (scheduledEvent, user) => {
  await awardScheduledEventXp(scheduledEvent, user);
});

client.on("voiceStateUpdate", async (oldState, newState) => {
  if (!newState.channelId || oldState.channelId === newState.channelId) return;
  if (newState.member?.user.bot) return;

  const events = newState.guild.scheduledEvents.cache.filter(
    event =>
      event.channelId === newState.channelId &&
      event.status === GuildScheduledEventStatus.Active
  );

  for (const scheduledEvent of events.values()) {
    const subscribedUsers = await scheduledEvent.fetchSubscribers().catch(() => null);
    if (!subscribedUsers?.has(newState.id)) continue;

    await awardScheduledEventXp(scheduledEvent, newState.member.user);
  }
});

/* =========================
   INTERACTIONS
========================= */
client.on("interactionCreate", async interaction => {
  try {
    if (interaction.isButton()) {
      if (interaction.customId === "psy_form_open") {
        return interaction.showModal(buildPsyFormModal());
      }

      if (interaction.customId.startsWith("psy_request_")) {
        if (!canUseStaffCommands(interaction)) {
          return safeReply(interaction, {
            content: "Tu n'as pas la permission de traiter cette demande.",
            ephemeral: true,
          });
        }

        const [action, userId] = interaction.customId.split(":");
        const status = action.replace("psy_request_", "");
        const user = await client.users.fetch(userId).catch(() => null);

        if (!user) {
          return safeReply(interaction, {
            content: "Utilisateur introuvable pour cette demande.",
            ephemeral: true,
          });
        }

        const embeds = interaction.message.embeds.map(embed => EmbedBuilder.from(embed));
        const statusLabel = {
          validate: "Validee",
          wait: "Mise en attente",
          refuse: "Refusee",
        }[status] || "Traitee";

        if (embeds[0]) {
          embeds[0]
            .setColor(
              status === "validate"
                ? LEVEL_COLORS.success
                : status === "refuse"
                  ? LEVEL_COLORS.danger
                  : LEVEL_COLORS.warning
            )
            .addFields({
              name: "Statut",
              value: `${statusLabel} par ${interaction.user}.`,
              inline: false,
            });
        }

        let waitingChannel = null;
        if (status === "wait") {
          const fieldValue = name =>
            interaction.message.embeds[0]?.fields?.find(field => field.name === name)?.value || null;
          const psyName = fieldValue("Psychologue");

          waitingChannel = await createFormWaitingChannel(
            interaction.guild,
            user,
            interaction.user,
            {
              date: fieldValue("Date"),
              psy: psyName,
              psyId: getPsyUserId(psyName),
              reason: fieldValue("Raison"),
              requestMessageId: interaction.message.id,
              requestChannelId: interaction.channelId,
            }
          );
        }

        await interaction.message.edit({
          embeds,
          components: buildPsyRequestStatusButtons(status),
        });

        const dmText = {
          validate: `Ta demande psy sur ${interaction.guild.name} a ete validee.`,
          wait: `Ta demande psy sur ${interaction.guild.name} a ete mise en attente. Salon: ${waitingChannel}.`,
          refuse: `Ta demande psy sur ${interaction.guild.name} a ete refusee.`,
        }[status];

        if (dmText) {
          await user.send(dmText).catch(() => null);
        }

        return safeReply(interaction, {
          content:
            status === "wait"
              ? `Demande mise en attente, salon cree: ${waitingChannel}.`
              : `Demande ${statusLabel.toLowerCase()}.`,
          ephemeral: true,
        });
      }

      const [action, channelId, userId] = interaction.customId.split(":");
      if (!action?.startsWith("form_")) return;

      if (!canUseStaffCommands(interaction)) {
        return safeReply(interaction, {
          content: "Tu n'as pas la permission d'utiliser ce bouton.",
          ephemeral: true,
        });
      }

      if (!interaction.channel || interaction.channel.id !== channelId) {
        return safeReply(interaction, {
          content: "Ce bouton ne correspond pas a ce salon.",
          ephemeral: true,
        });
      }

      if (!isManagedFormChannel(interaction.channel)) {
        return safeReply(interaction, {
          content: "Ce bouton ne peut etre utilise que dans un salon formulaire du bot.",
          ephemeral: true,
        });
      }

      if (action === "form_accept") {
        const data = ensureDataShape(loadData());
        const requestInfo = data.channels[channelId]?.psyRequest;

        if (requestInfo?.date && requestInfo?.psy) {
          const user = await client.users.fetch(userId).catch(() => null);

          if (!user) {
            return safeReply(interaction, {
              content: "Utilisateur du formulaire introuvable.",
              ephemeral: true,
            });
          }

          const appointment = saveAppointment(
            interaction.channel,
            user.id,
            requestInfo.date,
            "00:00",
            requestInfo.psy,
            requestInfo.psyId || getPsyUserId(requestInfo.psy)
          );

          await user
            .send(
              `Bonjour, ta demande psy a ete validee. Nous t'attendons le ${formatAppointmentText(appointment)}.`
            )
            .catch(() => {});

          await archiveChannel(interaction.channel);

          return safeReply(interaction, {
            content: `Formulaire valide pour ${user.tag}.`,
            ephemeral: true,
          });
        }

        return interaction.showModal(buildAcceptFormModal(channelId, userId));
      }

      if (action === "form_finish") {
        await finishFormChannel(interaction.channel);

        return safeReply(interaction, {
          content: "Salon termine + suppression automatique dans 24h activee.",
          ephemeral: true,
        });
      }

      if (action === "form_restore") {
        const restored = await restoreFormChannel(interaction.channel);

        return safeReply(interaction, {
          content: restored
            ? "Suppression annulee + salon restaure avec acces rendu a la personne concernee."
            : "Pas de donnees de suppression pour ce salon.",
          ephemeral: true,
        });
      }

      if (action === "form_reminder") {
        const data = ensureDataShape(loadData());
        const appointment = data.appointments[channelId];
        const targetUserId = appointment?.userId || data.channels[channelId]?.formUserId;

        if (!targetUserId) {
          return safeReply(interaction, {
            content: "Aucun utilisateur associe a ce formulaire.",
            ephemeral: true,
          });
        }

        if (appointment) {
          await sendAppointmentReminder(appointment, true);
        } else {
          const user = await client.users.fetch(targetUserId).catch(() => null);
          await user
            ?.send(`Rappel: merci de consulter ton salon formulaire sur ${interaction.guild.name}.`)
            .catch(() => null);
        }

        return safeReply(interaction, {
          content: `Rappel envoye a <@${targetUserId}>.`,
          ephemeral: true,
        });
      }
    }

    if (interaction.isModalSubmit()) {
      if (interaction.customId === "psy_form_modal") {
        const pseudo = interaction.fields.getTextInputValue("pseudo").trim();
        const date = interaction.fields.getTextInputValue("date").trim();
        const psyInput = interaction.fields.getTextInputValue("psy").trim();
        const raison = interaction.fields.getTextInputValue("raison").trim();
        const psy = psyInput.toLowerCase();

        if (!["hedi", "charlotte"].includes(psy)) {
          return safeReply(interaction, {
            content: "Le psy doit etre `hedi` ou `charlotte`.",
            ephemeral: true,
          });
        }

        const embed = new EmbedBuilder()
          .setColor(LEVEL_COLORS.info)
          .setAuthor({
            name: "Nouvelle demande psy",
            iconURL: interaction.user.displayAvatarURL({ size: 128 }),
          })
          .setDescription("Une nouvelle demande a ete envoyee depuis le formulaire interactif.")
          .addFields(
            { name: "Pseudo", value: pseudo.slice(0, 1024), inline: true },
            { name: "Date", value: date.slice(0, 1024), inline: true },
            {
              name: "Psychologue",
              value: psy === "hedi" ? "Hedi" : "Charlotte",
              inline: true,
            },
            { name: "Raison", value: raison.slice(0, 1024), inline: false },
            {
              name: "Envoye par",
              value: `${interaction.user} (${interaction.user.tag})`,
              inline: false,
            }
          )
          .setTimestamp();

        const destinationChannel = await client.channels
          .fetch(PSY_FORM_DESTINATION_CHANNEL_ID)
          .catch(() => null);

        if (!destinationChannel?.isTextBased?.()) {
          return safeReply(interaction, {
            content: "Le salon de destination du formulaire psy est introuvable.",
            ephemeral: true,
          });
        }

        await destinationChannel.send({
          embeds: [embed],
          components: buildPsyRequestButtons(interaction.user.id),
        });

        return safeReply(interaction, {
          content: `Demande envoyee dans <#${PSY_FORM_DESTINATION_CHANNEL_ID}>.`,
          ephemeral: true,
        });
      }

      const [action, channelId, userId] = interaction.customId.split(":");
      if (action !== "form_accept_modal") return;

      if (!canUseStaffCommands(interaction)) {
        return safeReply(interaction, {
          content: "Tu n'as pas la permission d'accepter ce formulaire.",
          ephemeral: true,
        });
      }

      if (!interaction.channel || interaction.channel.id !== channelId) {
        return safeReply(interaction, {
          content: "Ce formulaire ne correspond pas a ce salon.",
          ephemeral: true,
        });
      }

      if (!isManagedFormChannel(interaction.channel)) {
        return safeReply(interaction, {
          content: "Cette action ne peut etre utilisee que dans un salon formulaire du bot.",
          ephemeral: true,
        });
      }

      const date = interaction.fields.getTextInputValue("date");
      const heure = interaction.fields.getTextInputValue("heure");
      const psyInput = interaction.fields.getTextInputValue("psy");
      const psyId = extractUserId(psyInput);
      const user = await client.users.fetch(userId).catch(() => null);
      const psy = psyId ? await client.users.fetch(psyId).catch(() => null) : null;

      if (!user) {
        return safeReply(interaction, {
          content: "Utilisateur du formulaire introuvable.",
          ephemeral: true,
        });
      }

      const appointment = saveAppointment(
        interaction.channel,
        user.id,
        date,
        heure,
        psyInput,
        psy?.id || psyId
      );

      await user
        .send(
          `Bonjour, ton formulaire a ete valide. Nous t'attendons le ${formatAppointmentText(appointment)}.`
        )
        .catch(() => {});

      await archiveChannel(interaction.channel);

      return safeReply(interaction, {
        content: `Formulaire accepte pour ${user.tag}. Rappel automatique ${appointment.remindAt ? "programme" : "non programme: date/heure non reconnue"}.`,
        ephemeral: true,
      });
    }

    if (!interaction.isChatInputCommand()) return;

    const commandName = interaction.commandName;
    const sub = interaction.options.getSubcommand(false);
    const data = ensureDataShape(loadData());

    await sendCommandLog(interaction);

    const maintenance = data.settings.maintenance;
    const maintenanceAllowedCommands = new Set(["help", "maintenance"]);
    if (
      maintenance.enabled &&
      !maintenanceAllowedCommands.has(commandName) &&
      !canUseStaffCommands(interaction)
    ) {
      return safeReply(interaction, {
        content: `Le bot est en maintenance${maintenance.reason ? `: ${maintenance.reason}` : "."}`,
        ephemeral: true,
      });
    }

    if (commandName === "help") {
      const helpEmbed = new EmbedBuilder()
        .setColor(LEVEL_COLORS.primary)
        .setTitle("Centre d'aide")
        .setDescription("Les commandes importantes, regroupées pour aller vite.")
        .addFields(
          {
            name: "Progression",
            value: [
              "`/niveau [user]` - carte de progression d'un membre",
              "`/classement [categorie]` - top 10 XP, messages, réactions, vocal ou événements",
              "`/setniveau user:@membre niveau:...` - définir un niveau précis",
            ].join("\n"),
          },
          {
            name: "Gains d'XP",
            value: formatLevelGains(),
            inline: true,
          },
          {
            name: "Règles",
            value: [
              "Un membre mute ne gagne pas d'XP pendant qu'il est en vocal.",
              "Le chat d'un vocal donne moins d'XP qu'un salon texte classique.",
              "Les montees de niveau sont annoncees dans `level`.",
            ].join("\n"),
            inline: true,
          },
          {
            name: "Outils",
            value: [
              "`/help` - afficher cette aide",
              "`/signaler absence [raison]` - signaler une absence",
              "`/déplacé salon:#vocal` - déplacer les membres du vocal actuel",
              "`/mentioner membres-interesses` - mentionner les interesses de l'evenement actif",
              "`/maintenance on/off/status` - gerer le mode maintenance",
              "`/rdv fait user:@membre compte_rendu:...` - envoyer un compte rendu",
              "`/rdv aujourdhui` - afficher les rendez-vous du jour",
              "`/afficher psy` - afficher le formulaire psy",
            ].join("\n"),
          },
          {
            name: "Formulaires",
            value: [
              "`/formulaire attendre user:@membre` - crée un salon privé",
              "`/formulaire liste` - affiche les formulaires suivis",
              "`/formulaire accepter user:@membre date:... heure:... psy:@membre` - valide un formulaire",
              "`/formulaire terminer` - archive puis supprime apres 24h",
              "`/formulaire restaure` - restaure le salon et les accès",
            ].join("\n"),
          }
        )
        .setFooter({ text: "Astuce: /niveau montre directement l'XP restante." });

      return safeReply(interaction, {
        embeds: [helpEmbed],
        ephemeral: true,
      });
    }

    if (commandName === "afficher" && sub === "psy") {
      const embed = new EmbedBuilder()
        .setColor(LEVEL_COLORS.info)
        .setTitle("Demande psy")
        .setDescription(
          [
            "Clique sur le bouton ci-dessous pour envoyer une demande.",
            "Le formulaire demande ton pseudo, une date, le psychologue souhaite et la raison du rendez-vous.",
          ].join("\n")
        )
        .addFields({
          name: "Psychologues disponibles",
          value: "Hedi ou Charlotte",
          inline: false,
        });

      await interaction.channel.send({
        embeds: [embed],
        components: buildPsyFormButton(),
      });

      return safeReply(interaction, {
        content: "Message du formulaire psy publie.",
        ephemeral: true,
      });
    }

    if (commandName === "signaler" && sub === "absence") {
      const raison = interaction.options.getString("raison");
      const channel = interaction.guild.channels.cache.get(ABSENCE_CHANNEL_ID);

      if (!channel || !channel.isTextBased()) {
        return safeReply(interaction, {
          content: "❌ Salon d'absence introuvable.",
          ephemeral: true,
        });
      }

      const message = raison
        ? `🚨 ${interaction.user} a signalé une absence.\nRaison : ${raison}`
        : `🚨 ${interaction.user} a signalé une absence.`;

      await channel.send(message);

      return safeReply(interaction, {
        content: `✅ Absence signalée dans ${channel}.`,
        ephemeral: true,
      });
    }

    if (commandName === "niveau") {
      const user = interaction.options.getUser("user") || interaction.user;
      const levelInfo = getUserLevel(data, interaction.guild.id, user.id);
      const member = await interaction.guild.members.fetch(user.id).catch(() => null);
      const rankInfo = getUserRank(data, interaction.guild.id, user.id);

      return safeReply(interaction, {
        embeds: [buildLevelEmbed(user, levelInfo, member, rankInfo)],
        components: buildLevelComponents(levelInfo, rankInfo),
        ephemeral: true,
      });
    }

    if (commandName === "setniveau") {
      if (!canUseStaffCommands(interaction)) {
        return safeReply(interaction, {
          content: "❌ Tu n'as pas la permission d'utiliser cette commande.",
          ephemeral: true,
        });
      }

      const user = interaction.options.getUser("user", true);
      const targetLevel = interaction.options.getInteger("niveau", true);
      const shapedData = ensureDataShape(data);
      const levelInfo = getUserLevel(shapedData, interaction.guild.id, user.id);
      const totalXp = xpForLevelStart(targetLevel);

      levelInfo.xp = totalXp;
      saveData(shapedData);
      const rankInfo = getUserRank(shapedData, interaction.guild.id, user.id);

      const setLevelEmbed = new EmbedBuilder()
        .setColor(LEVEL_COLORS.success)
        .setAuthor({
          name: "Niveau mis à jour",
          iconURL: user.displayAvatarURL({ size: 128 }),
        })
        .setThumbnail(user.displayAvatarURL({ size: 256 }))
        .setDescription(`${user} est maintenant au **niveau ${targetLevel}**.`)
        .addFields(
          {
            name: "XP total",
            value: `${formatNumber(totalXp)} XP`,
            inline: true,
          },
          {
            name: "Prochaine étape",
            value: `${formatNumber(xpForNextLevel(targetLevel))} XP à gagner`,
            inline: true,
          },
          {
            name: "Progression",
            value: `\`${buildProgressBar(0, xpForNextLevel(targetLevel))}\` **0%**`,
            inline: false,
          }
        )
        .setTimestamp();

      return safeReply(interaction, {
        embeds: [setLevelEmbed],
        components: buildLevelComponents(levelInfo, rankInfo),
        ephemeral: true,
      });
    }

    if (commandName === "restaurer-niveaux") {
      if (!canUseStaffCommands(interaction)) {
        return safeReply(interaction, {
          content: "Tu n'as pas la permission d'utiliser cette commande.",
          ephemeral: true,
        });
      }

      await interaction.deferReply({ ephemeral: true });
      await restoreLevelsFromLevelUpChannel(interaction.guild, true);

      return safeReply(interaction, {
        content: `Restauration terminee depuis <#${LEVEL_UP_CHANNEL_ID}>.`,
        ephemeral: true,
      });
    }

    if (commandName === "classement") {
      const category = interaction.options.getString("categorie") || "xp";
      const categoryConfig = {
        xp: {
          title: "XP total",
          color: LEVEL_COLORS.gold,
          getValue: levelInfo => levelInfo.xp || 0,
          format: value => `${formatNumber(value)} XP`,
        },
        messages: {
          title: "Messages",
          color: LEVEL_COLORS.primary,
          getValue: levelInfo => levelInfo.messages || 0,
          format: value => `${formatNumber(value)} message${value > 1 ? "s" : ""}`,
        },
        reactions: {
          title: "Réactions",
          color: LEVEL_COLORS.high,
          getValue: levelInfo => levelInfo.reactions || 0,
          format: value => `${formatNumber(value)} reaction${value > 1 ? "s" : ""}`,
        },
        voice: {
          title: "Vocal",
          color: LEVEL_COLORS.low,
          getValue: levelInfo => levelInfo.voiceTicks || 0,
          format: value => formatVoiceTime(value * 30),
        },
        events: {
          title: "Événements",
          color: LEVEL_COLORS.mid,
          getValue: levelInfo => levelInfo.events || 0,
          format: value => `${formatNumber(value)} presence${value > 1 ? "s" : ""}`,
        },
      };
      const config = categoryConfig[category] || categoryConfig.xp;
      const shapedData = ensureDataShape(data);
      const guildLevels = shapedData.levels[interaction.guild.id] || {};
      const sortedMembers = getSortedLevelEntries(guildLevels, config.getValue);
      const topMembers = sortedMembers.slice(0, 10);
      const requesterRank = sortedMembers.findIndex(
        ([userId]) => userId === interaction.user.id
      );

      if (!topMembers.length) {
        const emptyEmbed = new EmbedBuilder()
          .setColor(config.color)
          .setTitle(`Classement ${config.title}`)
          .setDescription("Aucune donnée pour le moment.");

        return safeReply(interaction, {
          embeds: [emptyEmbed],
          ephemeral: true,
        });
      }

      const rankedMembers = await Promise.all(topMembers.map(async ([userId, levelInfo], index) => {
        const progress = getLevelProgress(levelInfo.xp);
        const value = config.getValue(levelInfo);
        const member = await interaction.guild.members.fetch(userId).catch(() => null);
        const name = member?.displayName || `Utilisateur ${userId}`;

        return {
          index,
          name,
          level: progress.level,
          totalXp: levelInfo.xp || 0,
          value: config.format(value),
        };
      }));

      const leaderboardEmbed = new EmbedBuilder()
        .setColor(config.color)
        .setTitle(`Classement ${config.title}`)
        .setDescription([
          `Top **${topMembers.length}** des membres les plus actifs.`,
          "Le podium affiche les trois premiers, puis la suite du classement continue dessous.",
        ].join("\n"))
        .setFooter({
          text:
            requesterRank >= 0
              ? `Ta position: #${requesterRank + 1}`
              : "Tu n'es pas encore classé dans cette catégorie.",
        })
        .setTimestamp();

      const podiumFields = rankedMembers.slice(0, 3).map(member => ({
        name: `${getRankLabel(member.index)} ${member.name}`,
        value: [
          `**${member.value}**`,
          `Niveau ${member.level}`,
          `${formatNumber(member.totalXp)} XP total`,
        ].join("\n"),
        inline: true,
      }));
      const restMembers = rankedMembers.slice(3);

      if (podiumFields.length) leaderboardEmbed.addFields(...podiumFields);

      if (restMembers.length) {
        leaderboardEmbed.addFields({
          name: "Suite du top",
          value: restMembers
            .map(member =>
              `${getRankLabel(member.index)} **${member.name}** - ${member.value} - niveau ${member.level}`
            )
            .join("\n"),
          inline: false,
        });
      }

      const guildIcon = interaction.guild.iconURL({ size: 256 });
      if (guildIcon) leaderboardEmbed.setThumbnail(guildIcon);

      return safeReply(interaction, {
        embeds: [leaderboardEmbed],
        components: buildLeaderboardComponents(
          config.title,
          sortedMembers.length,
          requesterRank
        ),
        ephemeral: false,
      });
    }

    if (!canUseStaffCommands(interaction)) {
      return safeReply(interaction, {
        content: "❌ Tu n'as pas la permission d'utiliser cette commande.",
        ephemeral: true,
      });
    }

    if (commandName === "mentioner" && sub === "membres-interesses") {
      await interaction.deferReply({ ephemeral: true });

      const { scheduledEvent, activeEvents } = await getActiveScheduledEventForInteraction(interaction);
      if (!scheduledEvent) {
        const detail = activeEvents.length
          ? "Plusieurs evenements sont actifs. Rejoins le vocal de l'evenement a mentionner puis relance la commande."
          : "Aucun evenement actif trouve sur ce serveur.";

        return safeReply(interaction, {
          content: detail,
          ephemeral: true,
        });
      }

      const subscribers = await fetchAllScheduledEventSubscribers(scheduledEvent);
      if (!subscribers.length) {
        return safeReply(interaction, {
          content: `Aucun membre interesse trouve pour ${scheduledEvent.name}.`,
          ephemeral: true,
        });
      }

      const eventChannel = scheduledEvent.channelId
        ? interaction.guild.channels.cache.get(scheduledEvent.channelId)
        : null;
      if (!eventChannel?.isVoiceBased?.()) {
        return safeReply(interaction, {
          content: `Impossible de verifier les presences pour ${scheduledEvent.name}: l'evenement n'est pas lie a un salon vocal.`,
          ephemeral: true,
        });
      }

      const absentSubscribers = subscribers.filter(user => !eventChannel.members.has(user.id));
      if (!absentSubscribers.length) {
        return safeReply(interaction, {
          content: `Tous les membres interesses par ${scheduledEvent.name} sont deja presents.`,
          ephemeral: true,
        });
      }

      const chunks = buildMentionChunks(absentSubscribers);
      for (const chunk of chunks) {
        await interaction.channel.send({
          content: `Membres interesses non presents pour **${scheduledEvent.name}** :\n${chunk.mentions}`,
          allowedMentions: { users: chunk.users.map(user => user.id) },
        });
      }

      return safeReply(interaction, {
        content: `${absentSubscribers.length} membre(s) interesse(s) non present(s) mentionne(s) pour ${scheduledEvent.name}.`,
        ephemeral: true,
      });
    }

    if (commandName === "maintenance") {
      const shapedData = ensureDataShape(data);
      const maintenance = shapedData.settings.maintenance;

      if (sub === "on") {
        maintenance.enabled = true;
        maintenance.reason = interaction.options.getString("raison") || null;
        maintenance.updatedAt = Date.now();
        maintenance.updatedBy = interaction.user.id;
        saveData(shapedData);

        return safeReply(interaction, {
          content: "Mode maintenance active.",
          components: buildMaintenanceComponents(maintenance),
          ephemeral: true,
        });
      }

      if (sub === "off") {
        maintenance.enabled = false;
        maintenance.reason = null;
        maintenance.updatedAt = Date.now();
        maintenance.updatedBy = interaction.user.id;
        saveData(shapedData);

        return safeReply(interaction, {
          content: "Mode maintenance desactive.",
          components: buildMaintenanceComponents(maintenance),
          ephemeral: true,
        });
      }

      if (sub === "status") {
        return safeReply(interaction, {
          content: "Etat actuel de la maintenance.",
          components: buildMaintenanceComponents(maintenance),
          ephemeral: true,
        });
      }
    }

    if (commandName === "rdv" && sub === "fait") {
      const user = interaction.options.getUser("user", true);
      const report = interaction.options.getString("compte_rendu", true);
      const sent = await user
        .send(
          [
            `Bonjour ${user.username},`,
            "",
            `Voici le compte rendu de ton rendez-vous sur ${interaction.guild.name} :`,
            "",
            report,
            "",
            `Envoye par ${interaction.user.tag}.`,
          ].join("\n")
        )
        .then(() => true)
        .catch(() => false);

      return safeReply(interaction, {
        content: sent
          ? `Compte rendu envoye en DM a ${user.tag}.`
          : `Impossible d'envoyer le compte rendu a ${user.tag}. Ses DM sont peut-etre fermes.`,
        ephemeral: true,
      });
    }

    if (commandName === "rdv" && sub === "aujourdhui") {
      return safeReply(interaction, {
        embeds: [
          buildAppointmentDayEmbed(
            interaction.guild,
            "Rendez-vous d'aujourd'hui",
            isToday
          ),
        ],
        ephemeral: true,
      });
    }

    if (commandName === "formulaire" && sub === "liste") {
      return safeReply(interaction, {
        embeds: [await buildFormListEmbed(interaction.guild)],
        ephemeral: true,
      });
    }

    if (commandName === "déplacé") {
      const targetChannel = interaction.options.getChannel("salon", true);
      const botMember = await interaction.guild.members.fetchMe();
      const member = await interaction.guild.members.fetch(interaction.user.id);
      const sourceChannel = member.voice.channel;

      if (!botMember.permissions.has(PermissionsBitField.Flags.MoveMembers)) {
        return safeReply(interaction, {
          content: "❌ Je n'ai pas la permission `Déplacer des membres`.",
          ephemeral: true,
        });
      }

      if (!sourceChannel) {
        return safeReply(interaction, {
          content: "❌ Tu dois être dans un salon vocal pour utiliser cette commande.",
          ephemeral: true,
        });
      }

      if (sourceChannel.id === targetChannel.id) {
        return safeReply(interaction, {
          content: "❌ Le salon de destination est déjà ton salon vocal actuel.",
          ephemeral: true,
        });
      }

      const membersToMove = [...sourceChannel.members.values()];
      let moved = 0;
      let failed = 0;

      for (const voiceMember of membersToMove) {
        try {
          await voiceMember.voice.setChannel(
            targetChannel,
            `Commande /déplacé par ${interaction.user.tag}`
          );
          moved += 1;
        } catch (error) {
          failed += 1;
          console.warn(
            `Impossible de déplacer ${voiceMember.user.tag} vers ${targetChannel.name}:`,
            error
          );
        }
      }

      const failedText = failed ? ` (${failed} échec${failed > 1 ? "s" : ""})` : "";

      return safeReply(interaction, {
        content: `✅ ${moved} membre${moved > 1 ? "s" : ""} déplacé${moved > 1 ? "s" : ""} vers ${targetChannel}.${failedText}`,
        ephemeral: true,
      });
    }

    /* =========================
       ACCEPTER
    ========================= */
    if (sub === "accepter") {
      const user = interaction.options.getUser("user");
      const date = interaction.options.getString("date");
      const heure = interaction.options.getString("heure");
      const psy = interaction.options.getUser("psy");
      const appointment = saveAppointment(
        interaction.channel,
        user.id,
        date,
        heure,
        psy.tag,
        psy.id
      );

      try {
        await user.send(
          `Bonjour, ton formulaire a été validé. Nous t'attendons le ${formatAppointmentText(appointment)}.`
        );
      } catch {}

      await archiveChannel(interaction.channel);

      return safeReply(interaction, {
        content: `✅ Formulaire accepté pour ${user.tag}. Rappel automatique ${appointment.remindAt ? "programmé" : "non programmé : date/heure non reconnue"}.`,
        ephemeral: true,
      });
    }

    /* =========================
       ATTENTE (SALON PRIVÉ)
    ========================= */
    if (sub === "attendre") {
      const user = interaction.options.getUser("user");

      const name = `${FORM_CHANNEL_PREFIX}${user.username.toLowerCase()}`;
      const archiveCategory = ARCHIVE_CATEGORY_ID
        ? interaction.guild.channels.cache.get(ARCHIVE_CATEGORY_ID)
        : null;

      const channel = await interaction.guild.channels.create({
        name,
        type: ChannelType.GuildText,
        parent: archiveCategory?.id,
        permissionOverwrites: [
          {
            id: interaction.guild.id,
            deny: [PermissionsBitField.Flags.ViewChannel],
          },
          {
            id: user.id,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
            ],
          },
          {
            id: FORM_ACCESS_ROLE_ID,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
            ],
          },
          {
            id: interaction.user.id,
            allow: [
              PermissionsBitField.Flags.ViewChannel,
              PermissionsBitField.Flags.SendMessages,
            ],
          },
        ],
      });

      markManagedChannel(channel, { formUserId: user.id });
      await channel.send({
        content: `📌 Salon de confirmation pour ${user}`,
        components: buildFormButtons(channel.id, user.id),
      });

      return safeReply(interaction, {
        content: `📁 Salon créé : ${channel}`,
        ephemeral: true,
      });
    }

    /* =========================
       TERMINER
    ========================= */
    if (sub === "terminer") {
      const channel = interaction.channel;

      if (!isManagedFormChannel(channel)) {
        return safeReply(interaction, {
          content: "❌ Cette commande ne peut être utilisée que dans un salon formulaire du bot.",
          ephemeral: true,
        });
      }

      await finishFormChannel(channel);

      return safeReply(interaction, {
        content: "📦 Salon terminé + suppression automatique dans 24h activée.",
        ephemeral: true,
      });
    }

    /* =========================
       RESTAURE
    ========================= */
    if (sub === "restaure") {
      const channel = interaction.channel;

      if (!isManagedFormChannel(channel)) {
        return safeReply(interaction, {
          content: "❌ Cette commande ne peut être utilisée que dans un salon formulaire du bot.",
          ephemeral: true,
        });
      }

      const restored = await restoreFormChannel(channel);

      if (!restored) {
        return safeReply(interaction, {
          content: "❌ Pas de données de suppression pour ce salon.",
          ephemeral: true,
        });
      }

      return safeReply(interaction, {
        content: "♻️ Suppression annulée + salon restauré avec accès rendu à la personne concernée.",
        ephemeral: true,
      });
    }
  } catch (error) {
    console.error("Erreur interaction:", error);

    return safeReply(interaction, {
      content: "❌ Une erreur est survenue pendant le traitement de la commande.",
      ephemeral: true,
    });
  }
});

/* =========================
   KEEP-ALIVE (24/7)
========================= */
let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 5;
const RECONNECT_DELAY_MS = 5000;

// Heartbeat pour garder la connexion active
setInterval(() => {
  if (client.isReady()) {
    // Bot est connecté et actif
    if (reconnectAttempts > 0) {
      console.log(`✅ Reconnexion réussie! (${new Date().toLocaleString("fr-FR")})`);
      reconnectAttempts = 0;
    }
  } else if (client.status !== 0) {
    // Bot n'est pas connecté, tentative de reconnexion
    console.warn(`⚠️ Bot déconnecté. Tentative de reconnexion... (${new Date().toLocaleString("fr-FR")})`);
    if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
      reconnectAttempts++;
      setTimeout(() => {
        client.login(TOKEN).catch(error => {
          console.error(`❌ Reconnexion échouée (tentative ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS}):`, error?.message);
        });
      }, RECONNECT_DELAY_MS);
    }
  }
}, 30 * 1000); // Vérifier toutes les 30 secondes

// Gestion des reconnexions Discord.js
client.on("shardDisconnect", (closeEvent, shardId) => {
  console.warn(`🔌 Shard ${shardId} déconnecté (code: ${closeEvent?.code})`);
});

client.on("shardError", (error, shardId) => {
  console.error(`❌ Erreur shard ${shardId}:`, error?.message);
});

client.on("error", (error) => {
  console.error("❌ Erreur client Discord:", error?.message);
});

/* =========================
   LOGIN
========================= */
console.log("Démarrage du bot Discord...");
console.log(`Node: ${process.version}`);
console.log(`DISCORD_TOKEN: ${TOKEN ? `présent (${TOKEN.length} caractères)` : "absent"}`);
console.log(`DISCORD_CLIENT_ID: ${CLIENT_ID || "non configure (auto apres connexion)"}`);
console.log(`DISCORD_GUILD_ID: ${GUILD_IDS.length} serveur(s) configuré(s)`);

client.login(TOKEN).catch(error => {
  console.error("Erreur de connexion Discord:", error);
  if (error?.code === "TokenInvalid") {
    console.error(
      "Le token Discord est invalide. Regénère-le dans Discord Developer Portal > Bot > Reset Token, puis mets-le dans DISCORD_TOKEN sans 'Bot ' et sans guillemets."
    );
  }
  process.exit(1);
});
