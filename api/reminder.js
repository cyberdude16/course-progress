import { metric } from '@vercel/functions';
import { handleSchedule } from '@vercel/schedules';
import { listKeys, readJson, writeJson } from './lib/blob.js';

const MAX_AGE_MS = 30 * 60 * 1000;

function esc(value) {
  return String(value).replace(/[&<>"']/g, function (ch) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
  });
}

export function buildReminder(courses) {
  const groups = (Array.isArray(courses) ? courses : []).map(function (course) {
    return {
      title: String(course.title || 'Untitled course'),
      topics: (Array.isArray(course.topics) ? course.topics : [])
        .filter(function (topic) { return !topic.done; })
        .map(function (topic) { return String(topic.title || 'Untitled topic'); })
    };
  }).filter(function (group) { return group.topics.length > 0; });

  const count = groups.reduce(function (sum, group) { return sum + group.topics.length; }, 0);
  if (!count) return null;

  const lines = ['You have ' + count + (count === 1 ? ' topic' : ' topics') + ' left in your syllabus:', ''];
  groups.forEach(function (group) {
    lines.push(group.title);
    group.topics.forEach(function (topic) { lines.push('- ' + topic); });
    lines.push('');
  });
  lines.push('Open your dashboard: https://course-progress-tau.vercel.app');

  const html = '<p>You have <strong>' + count + (count === 1 ? ' topic' : ' topics') + '</strong> left in your syllabus:</p>' +
    groups.map(function (group) {
      return '<p><strong>' + esc(group.title) + '</strong></p><ul>' +
        group.topics.map(function (topic) { return '<li>' + esc(topic) + '</li>'; }).join('') + '</ul>';
    }).join('') +
    '<p><a href="https://course-progress-tau.vercel.app">Open your dashboard</a></p>';

  return { count: count, text: lines.join('\n'), html: html };
}

export function localTime(date, timezone) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date).reduce(function (result, part) {
    if (part.type !== 'literal') result[part.type] = part.value;
    return result;
  }, {});
  return {
    date: parts.year + '-' + parts.month + '-' + parts.day,
    minutes: Number(parts.hour) * 60 + Number(parts.minute)
  };
}

function targetMinutes(value) {
  const parts = String(value || '12:35').split(':');
  return Number(parts[0]) * 60 + Number(parts[1]);
}

export const POST = handleSchedule(async function (metadata) {
  const startedAt = performance.now();
  if (Date.now() - metadata.scheduledAt.getTime() > MAX_AGE_MS) {
    console.log('Skipping stale reminder ' + metadata.executionId);
    return;
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.REMINDER_FROM || 'onboarding@resend.dev';
  if (!apiKey) throw new Error('RESEND_API_KEY must be configured');

  const keys = await listKeys('u/');
  const settingsKeys = keys.filter(function (key) { return /^u\/[^/]+\/settings\.json$/.test(key); });
  metric('reminder.users_checked', settingsKeys.length);

  for (const settingsKey of settingsKeys) {
    const match = settingsKey.match(/^u\/([^/]+)\/settings\.json$/);
    if (!match) continue;
    const userId = match[1];
    const settings = await readJson(settingsKey);
    if (!settings || settings.reminderEnabled === false) continue;

    const now = localTime(new Date(), settings.timezone || 'Africa/Accra');
    if (now.minutes < targetMinutes(settings.reminderTime)) continue;
    if (settings.lastSentDate === now.date) continue;

    const progress = await readJson('u/' + userId + '/progress.json');
    const reminder = buildReminder(progress && progress.courses);
    if (!reminder) continue;

    try {
      const response = await fetch(process.env.RESEND_API_URL || 'https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + apiKey,
          'content-type': 'application/json',
          'idempotency-key': 'reminder-' + userId + '-' + now.date
        },
        body: JSON.stringify({
          from,
          to: [settings.reminderEmail],
          subject: settings.reminderSubject || 'Your syllabus has pending topics',
          text: reminder.text,
          html: reminder.html
        })
      });

      if (!response.ok) {
        throw new Error('Resend rejected the reminder (' + response.status + ')');
      }

      await writeJson(settingsKey, { ...settings, lastSentDate: now.date });
      metric('reminder.sent', 1, { outcome: 'success' });
      console.log('Reminder sent to ' + settings.reminderEmail + ' with ' + reminder.count + ' pending topics');
    } catch (error) {
      metric('reminder.sent', 1, { outcome: 'error' });
      console.error('Reminder failed for ' + userId, error);
    }
  }

  metric('reminder.duration_ms', performance.now() - startedAt);
});
