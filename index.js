require('dotenv').config();
const {
  Client,
  GatewayIntentBits,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
} = require('discord.js');
const { getSheet, getRange } = require('./services/sheets');

const requiredEnv = [
  'DISCORD_TOKEN',
  'CLIENT_ID',
  'GUILD_ID',
  'OWNER_ID',
  'SPREADSHEET_ID',
];

for (const key of requiredEnv) {
  if (!process.env[key]) {
    console.error(`Missing environment variable: ${key}`);
    process.exit(1);
  }
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds],
});

const commands = [
  new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check that the bot is working'),

  new SlashCommandBuilder()
    .setName('table')
    .setDescription('Show season standings')
    .addIntegerOption((option) =>
      option
        .setName('season')
        .setDescription('Season number, e.g. 25')
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('table-current')
    .setDescription('Show the current season standings'),

  new SlashCommandBuilder()
    .setName('buckets')
    .setDescription('Show current bucket allocations'),

  new SlashCommandBuilder()
    .setName('cars')
    .setDescription('Show the cars used for the current season'),

  new SlashCommandBuilder()
    .setName('season')
    .setDescription('Show the calendar for a season')
    .addIntegerOption((option) =>
      option
        .setName('season')
        .setDescription('Season number, e.g. 25')
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName('next')
    .setDescription('Show the next scheduled event'),

  new SlashCommandBuilder()
    .setName('info')
    .setDescription('Show available bot commands'),
].map((command) => command.toJSON());

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_TOKEN);

  console.log('Registering slash commands...');

  await rest.put(
    Routes.applicationGuildCommands(
      process.env.CLIENT_ID,
      process.env.GUILD_ID
    ),
    { body: commands }
  );

  console.log('Slash commands registered.');
}

function pad(value, width) {
  return String(value ?? '').padEnd(width);
}

function truncate(value, width) {
  const text = String(value ?? '');
  if (text.length <= width) return text;
  return `${text.slice(0, width - 1)}…`;
}

function getBucketEmoji(bucket) {
  const value = String(bucket ?? '').trim();

  if (value === '4') return '🟨';
  if (value === '3') return '🟩';
  if (value === '2') return '🟦';
  if (value === '1') return '🟥';

  return '⬜';
}

function formatBucketDisplay(bucket) {
  const value = String(bucket ?? '').trim();
  if (!value) return '';
  return `${getBucketEmoji(value)}${value}`;
}

function formatToThreeDp(value) {
  if (value === null || value === undefined || value === '') return '';

  const numeric = Number.parseFloat(String(value).replace(/,/g, ''));
  if (Number.isNaN(numeric)) {
    return String(value);
  }

  return numeric.toFixed(3);
}

function getCurrentSeasonFromRange(rows) {
  const firstValue = rows?.[0]?.[0];

  if (!firstValue || String(firstValue).trim() === '') {
    throw new Error('Could not find current season value.');
  }

  return String(firstValue).trim();
}

function formatStandingsTable(season, rows) {
  const lines = [];
  lines.push('Pos Driver                Bkt   Pts   Wins');
  lines.push('--- -------------------- ----- ----- ----');

  for (const row of rows) {
    const pos = pad(row[0], 3);
    const driver = pad(row[1], 20);
    const bucket = pad(formatBucketDisplay(row[2]), 5);
    const points = pad(row[3], 5);
    const wins = pad(row[4], 4);

    lines.push(`${pos} ${driver} ${bucket} ${points} ${wins}`);
  }

  return `**Season ${season} Standings**\n\`\`\`\n${lines.join('\n')}\n\`\`\``;
}

function formatBucketsTable(rows) {
  const lines = [];
  lines.push('Driver              Bkt   Avg Gap');
  lines.push('------------------- ----- --------');

  for (const row of rows) {
    const name = pad(row[0], 19);
    const bucket = pad(formatBucketDisplay(row[1]), 5);
    const avg = pad(formatToThreeDp(row[2]), 8);

    lines.push(`${name} ${bucket} ${avg}`);
  }

  return `**Current Buckets**\n\`\`\`\n${lines.join('\n')}\n\`\`\``;
}

function formatCarsTable(rows) {
  const lines = [];
  lines.push('Year   Make                 Model');
  lines.push('------ -------------------- ------------------------------');

  for (const row of rows) {
    const year = pad(row[0], 6);
    const make = pad(truncate(row[1], 20), 20);
    const model = truncate(row[2], 30);

    lines.push(`${year} ${make} ${model}`);
  }

  return `**Cars Used**\n\`\`\`\n${lines.join('\n')}\n\`\`\``;
}

function formatRoundTitle(row, width) {
  const round = row[2];
  const track = row[3];
  const ribbon = row[4];

  return pad(truncate(`Round ${round}: ${track} (${ribbon})`, width), width);
}

function formatRoundMeta(row, width) {
  const timeWeather = row[5];
  const laps = row[6];

  return pad(truncate(`Time: ${timeWeather} | Laps: ${laps}`, width), width);
}

function parseDateValue(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }

  if (value instanceof Date) {
    const parsed = new Date(value);
    parsed.setHours(0, 0, 0, 0);
    return parsed;
  }

  if (typeof value === 'number' && Number.isFinite(value)) {
    const excelEpoch = new Date(1899, 11, 30);
    const parsed = new Date(excelEpoch.getTime() + value * 86400000);
    parsed.setHours(0, 0, 0, 0);
    return parsed;
  }

  const text = String(value).trim();
  if (!text) return null;

  let match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (match) {
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = Number(match[3]);

    const parsed = new Date(year, month - 1, day);
    parsed.setHours(0, 0, 0, 0);
    return parsed;
  }

  match = text.match(/^Date\(([^)]+)\)$/);
  if (match) {
    const parts = match[1]
      .split(',')
      .map((part) => Number(part.trim()))
      .filter((part) => Number.isFinite(part));

    if (parts.length >= 3) {
      const [year, monthIndex, day] = parts;
      const parsed = new Date(year, monthIndex, day);
      parsed.setHours(0, 0, 0, 0);
      return parsed;
    }
  }

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }

  parsed.setHours(0, 0, 0, 0);
  return parsed;
}

function formatDisplayDate(value) {
  const parsed = parseDateValue(value);

  if (!parsed) {
    return String(value ?? '').trim();
  }

  const day = parsed.getDate();
  const month = parsed.toLocaleString('en-GB', { month: 'long' });
  const year = parsed.getFullYear();

  return `${day} ${month} ${year}`;
}

function formatSeasonCalendar(season, rows) {
  const COLUMN_WIDTH = 42;
  const GAP = '    ';
  const groupedByDate = new Map();

  for (const row of rows) {
    const date = String(row[1] ?? '').trim();

    if (!groupedByDate.has(date)) {
      groupedByDate.set(date, []);
    }

    groupedByDate.get(date).push(row);
  }

  const lines = [];

  for (const [date, dateRows] of groupedByDate.entries()) {
    lines.push(formatDisplayDate(date));
    lines.push('');

    for (let i = 0; i < dateRows.length; i += 2) {
      const left = dateRows[i];
      const right = dateRows[i + 1];

      const leftTitle = formatRoundTitle(left, COLUMN_WIDTH);
      const leftMeta = formatRoundMeta(left, COLUMN_WIDTH);

      const rightTitle = right ? formatRoundTitle(right, COLUMN_WIDTH) : '';
      const rightMeta = right ? formatRoundMeta(right, COLUMN_WIDTH) : '';

      lines.push(`${leftTitle}${GAP}${rightTitle}`);
      lines.push(`${leftMeta}${GAP}${rightMeta}`);
      lines.push('');
    }
  }

  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  return `**Season ${season} Calendar**\n\`\`\`\n${lines.join('\n')}\n\`\`\``;
}

function formatNextEventEmbed(season, date, rows) {
  const embed = new EmbedBuilder()
    .setTitle(`🏁 Next Race Night — Season ${season}`)
    .setDescription(formatDisplayDate(date))
    .setColor(0x00b0f4);

  if (isShakedownEvent(rows)) {
    embed.addFields({
      name: '\u200B',
      value: 'Shakedown',
      inline: false,
    });
    return embed;
  }

  const left = rows[0];
  const right = rows[1];

  const leftText =
    `**Round ${left[2]}**\n` +
    `${left[3]} (${left[4]})\n` +
    `⏱ ${left[5]} | 🏁 ${left[6]} laps`;

  const rightText = right
    ? `**Round ${right[2]}**\n` +
      `${right[3]} (${right[4]})\n` +
      `⏱ ${right[5]} | 🏁 ${right[6]} laps`
    : '\u200B';

  embed.addFields(
    { name: '\u200B', value: leftText, inline: true },
    { name: '\u200B', value: '\u200B', inline: true },
    { name: '\u200B', value: rightText, inline: true }
  );

  return embed;
}

function formatInfoMessage() {
  return [
    '**ICRC Bot Commands**',
    '```',
    '/table season:<number>   Show standings for a specific season',
    '/table-current          Show standings for the current season',
    '/buckets                Show current bucket allocations',
    '/cars                   Show the cars used this season',
    '/season season:<number> Show the full calendar for a season',
    '/next                   Show the next scheduled event',
    '/info                   Show this help message',
    '```',
  ].join('\n');
}

function isStandingsDataRow(row) {
  const pos = String(row[0] ?? '').trim();
  const driver = String(row[1] ?? '').trim();

  return pos !== '' && driver !== '' && Number.isFinite(Number(pos));
}

function extractSeasonStandings(rows) {
  const standings = [];
  let started = false;

  for (const row of rows) {
    const driver = String(row[1] ?? '').trim();

    if (!started) {
      if (isStandingsDataRow(row)) {
        started = true;
        standings.push(row);
      }
      continue;
    }

    if (driver === '') {
      break;
    }

    if (isStandingsDataRow(row)) {
      standings.push(row);
    }
  }

  return standings;
}

function extractBucketRows(rows) {
  return rows.filter((row) => {
    const name = row[0];
    return name && String(name).trim() !== '';
  });
}

function extractCars(rows) {
  return rows.filter((row) => {
    const year = String(row[0] ?? '').trim();
    const make = String(row[1] ?? '').trim();
    const model = String(row[2] ?? '').trim();

    if (
      year.toLowerCase() === 'year' &&
      make.toLowerCase() === 'make' &&
      model.toLowerCase() === 'model'
    ) {
      return false;
    }

    return year !== '' || make !== '' || model !== '';
  });
}

function normaliseSeasonValue(value) {
  const text = String(value ?? '').trim();
  if (!text) return '';

  const numeric = Number(text);
  if (Number.isFinite(numeric)) {
    return String(numeric);
  }

  return text;
}

function extractSeasonCalendarRows(rows, season) {
  const targetSeason = normaliseSeasonValue(season);

  const calendarRows = rows.filter((row) => {
    const rowSeason = normaliseSeasonValue(row[0]);
    const roundValue = String(row[2] ?? '').trim();
    const roundNumber = Number(roundValue);

    return (
      rowSeason === targetSeason &&
      roundValue !== '' &&
      Number.isFinite(roundNumber)
    );
  });

  calendarRows.sort((a, b) => {
    const roundA = Number(a[2] ?? 0);
    const roundB = Number(b[2] ?? 0);
    return roundA - roundB;
  });

  return calendarRows;
}

function extractCalendarEventRows(rows) {
  return rows.filter((row) => {
    const season = String(row[0] ?? '').trim();
    const date = String(row[1] ?? '').trim();
    const environment = String(row[3] ?? '').trim();

    return season !== '' && date !== '' && environment !== '';
  });
}

function isShakedownEvent(rows) {
  return rows.some((row) => {
    const environment = String(row[3] ?? '').trim().toLowerCase();
    return environment === 'shakedown';
  });
}

function getNextCalendarEvent(rows) {
  const groupedByDate = new Map();

  for (const row of rows) {
    const parsedDate = parseDateValue(row[1]);
    if (!parsedDate) continue;

    const key = parsedDate.toISOString();

    if (!groupedByDate.has(key)) {
      groupedByDate.set(key, {
        date: row[1],
        parsedDate,
        season: String(row[0] ?? '').trim(),
        rows: [],
      });
    }

    groupedByDate.get(key).rows.push(row);
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const sortedEvents = Array.from(groupedByDate.values())
    .filter((event) => event.parsedDate !== null)
    .sort((a, b) => a.parsedDate.getTime() - b.parsedDate.getTime());

  for (const event of sortedEvents) {
    if (event.parsedDate.getTime() >= today.getTime()) {
      event.rows.sort((a, b) => {
        const roundA = Number(a[2] || 0);
        const roundB = Number(b[2] || 0);
        return roundA - roundB;
      });

      return event;
    }
  }

  return null;
}

client.once('ready', () => {
  console.log(`Logged in as ${client.user.tag}`);
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;

  try {
    if (interaction.commandName === 'ping') {
      await interaction.reply('Bot is working.');
      return;
    }

    if (interaction.commandName === 'table') {
      const season = interaction.options.getInteger('season');
      const sheetName = `Season ${season}`;

      await interaction.deferReply();

      const rows = await getSheet(sheetName);
      const standings = extractSeasonStandings(rows);

      if (standings.length === 0) {
        await interaction.editReply(
          `No standings data found for Season ${season}.`
        );
        return;
      }

      await interaction.editReply(formatStandingsTable(season, standings));
      return;
    }

    if (interaction.commandName === 'table-current') {
      await interaction.deferReply();

      const currentSeasonRows = await getRange('Dashboard', 'P2:P2');
      const season = getCurrentSeasonFromRange(currentSeasonRows);
      const sheetName = `Season ${season}`;

      const rows = await getSheet(sheetName);
      const standings = extractSeasonStandings(rows);

      if (standings.length === 0) {
        await interaction.editReply(
          `No standings data found for Season ${season}.`
        );
        return;
      }

      await interaction.editReply(formatStandingsTable(season, standings));
      return;
    }

    if (interaction.commandName === 'buckets') {
      await interaction.deferReply();

      const rows = await getRange('Dashboard', 'A3:C');
      const buckets = extractBucketRows(rows);

      if (buckets.length === 0) {
        await interaction.editReply('No bucket data found.');
        return;
      }

      await interaction.editReply(formatBucketsTable(buckets));
      return;
    }

    if (interaction.commandName === 'cars') {
      await interaction.deferReply();

      const rows = await getRange('Dashboard', 'F2:H');
      const cars = extractCars(rows);

      if (cars.length === 0) {
        await interaction.editReply('No car data found.');
        return;
      }

      await interaction.editReply(formatCarsTable(cars));
      return;
    }

    if (interaction.commandName === 'season') {
      const season = interaction.options.getInteger('season');

      await interaction.deferReply();

      const rows = await getRange('Calendar', 'A:G');
      const calendarRows = extractSeasonCalendarRows(rows, season);

      if (calendarRows.length === 0) {
        await interaction.editReply(
          `No calendar data found for Season ${season}.`
        );
        return;
      }

      await interaction.editReply(formatSeasonCalendar(season, calendarRows));
      return;
    }

    if (interaction.commandName === 'next') {
      await interaction.deferReply();

      const rows = await getRange('Calendar', 'A:G');
      const calendarRows = extractCalendarEventRows(rows);
      const nextEvent = getNextCalendarEvent(calendarRows);

      if (!nextEvent) {
        await interaction.editReply('No upcoming events found.');
        return;
      }

      await interaction.editReply({
        embeds: [
          formatNextEventEmbed(nextEvent.season, nextEvent.date, nextEvent.rows),
        ],
      });
      return;
    }

    if (interaction.commandName === 'info') {
      await interaction.reply(formatInfoMessage());
      return;
    }
  } catch (error) {
    console.error('Error handling interaction:', error);

    const message = 'Something went wrong while running that command.';

    if (interaction.deferred || interaction.replied) {
      await interaction.followUp({
        content: message,
        ephemeral: true,
      });
    } else {
      await interaction.reply({
        content: message,
        ephemeral: true,
      });
    }
  }
});

async function main() {
  await registerCommands();
  await client.login(process.env.DISCORD_TOKEN);
}

main().catch((error) => {
  console.error('Startup failed:', error);
  process.exit(1);
});