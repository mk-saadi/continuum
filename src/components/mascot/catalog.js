import { MASCOT_STATES } from '../../lib/particleMascot.mjs';
export const expressions = Object.keys(MASCOT_STATES);
export const label = state => ({
    idle: 'Idle', thinking: 'Thinking', 'thinking-scan': 'Thinking scan',
    files:'Files', 'file-process':'Processing files', subagents:'Subagents', crew:'Crew',
    working: 'Working', analytical: 'Analytical', terminal: 'Terminal',
    listening: 'Listening', happy: 'Happy', excited: 'Excited', annoyed: 'Annoyed', confused: 'Confused',
    sleepy: 'Sleepy', laughing: 'Laughing', 'error-nan': 'Technical issue',
    'error-xx': 'Request failed', 'error-alt': 'Request failed (! !)'
}[state] || 'Idle');
