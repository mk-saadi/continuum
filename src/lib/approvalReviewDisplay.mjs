import { steeringRunIdForMessage } from './steeringDisplay.mjs';

function timestamp(value) {
  if (!value) return NaN;
  return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : value.replace(' ', 'T') + 'Z');
}

export function approvalReviewsForMessage(reviews = [], message, messages = []) {
  const runId = steeringRunIdForMessage(message);
  if (!runId) return [];
  const index = messages.indexOf(message);
  const previousUser = messages.slice(0, index).findLast(item => item.role === 'user');
  const nextUser = messages.slice(index + 1).find(item => item.role === 'user');
  const start = timestamp(previousUser?.created_at);
  const end = nextUser ? timestamp(nextUser.created_at) : Infinity;
  // Older audit rows lack run IDs. Only associate an unambiguous single reply
  // with its user-turn interval; never guess between regeneration variants.
  const turnReplies = messages.filter((item, position) => item.role === 'assistant' &&
    position > messages.indexOf(previousUser) && (!nextUser || position < messages.indexOf(nextUser)));
  const legacySafe = index >= 0 && previousUser && turnReplies.length === 1 && (message.variants?.length ?? 0) <= 1;
  return reviews.filter(item => {
    if (item.runId) return item.runId === runId;
    const time = timestamp(item.waitingSince);
    return legacySafe && time >= start && time < end;
  });
}
