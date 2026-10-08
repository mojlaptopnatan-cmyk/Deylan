// How a schedule's repeat reads in Settings (shared with the renderer).
const NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const describeRepeat = r => {
  if (r.type === 'daily') return `Every day at ${r.time}`;
  if (r.type === 'weekly') return `${r.days.join() === '1,2,3,4,5' ? 'Weekdays' : r.days.join() === '0,6' ? 'Weekends' : r.days.map(d => NAMES[d]).join(', ')} at ${r.time}`;
  if (r.type === 'hours') return r.every === 1 ? 'Every hour' : `Every ${r.every} hours`;
  return `Once, ${new Date(r.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`;
};

export const DAY_NAMES = NAMES;
