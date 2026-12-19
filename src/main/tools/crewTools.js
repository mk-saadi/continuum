'use strict';
const definition = { type: 'function', function: {
  name: 'manage_crew',
  description: 'Coordinate this explicitly @crew-enabled Workspace request. inspect returns tasks first, including ready_to_complete and completion_blocker; use task_id for full findings. Add members and tasks, dispatch pending tasks with task_id and member name (no claim needed); queued dependencies start when ready. Members retain their session context. wait sleeps for a Crew event (up to 30 seconds) and returns changed statuses only. Complete only with actual evidence; block with the reason. cancel stops one task (task_id) or the whole Crew (omit task_id), including queued inference. inspect includes shared aggregate tool budget consumption. message sends to recipient (member name or lead) and wakes an idle member; inspect includes three short message previews. read_messages after_id lists five previews; read_messages message_id and offset pages full message/reply text (2000 characters per page). Create/get the main update_plan plan before adding assignments; link each with plan_step_id. Only the lead updates overall plan progress. Member reports do not complete assignments.',
  parameters: { type: 'object', additionalProperties: false, required: ['operation'], properties: {
    operation: { type: 'string', enum: ['inspect', 'add_member', 'add_task', 'link_task', 'claim', 'release', 'complete', 'block', 'cancel', 'dispatch', 'message', 'wait', 'read_messages'] },
    after_id: {type:'integer',minimum:0,description:'read_messages: list messages after this ID; use next_after_id for the next page.'},
    message_id: {type:'integer',minimum:1,description:'read_messages: exact message ID for full message/reply text; page using offset and next_offset.'},
    recipient: {type:'string',description:'message: registered member name or lead.'},
    message: {type:'string',maxLength:2000,description:'message: concise peer evidence or instruction. No acknowledgement loops.'},
    name: { type: 'string', description: 'add_member/claim/dispatch: lowercase member name, at most 32 characters.' },
    profile: { type: 'string', enum: ['research', 'workspace_worker', 'reviewer'] },
    description: { type: 'string', maxLength: 2000, description: 'add_task: scope, exclusions and acceptance criteria.' },
    plan_step_id: { type: 'integer', minimum: 1, description: 'add_task/link_task: required stable step ID from this chat’s main update_plan plan.' },
    dependencies: { type: 'array', maxItems: 50, uniqueItems: true, items: { type: 'string' }, description: 'add_task: existing prerequisite task IDs.' },
    task_id: { type: 'string', description: 'dispatch/claim/release/complete/block/cancel: exact task ID from inspect.' },
    offset: { type: 'integer', minimum: 0, description: 'inspect: task page offset (10 tasks/page); task_id returns one full task. read_messages with message_id: character offset from next_offset.' },
    evidence: { type: 'string', maxLength: 4000, description: 'complete/block: actual outcome evidence or blocker; required.' },
  } },
} };
const memberDefinition = structuredClone(definition);
memberDefinition.function.description = 'Use wait_for_message to sleep until mail arrives without completing your assignment; never poll an empty mailbox. Use report with your task_id, status (working, finished, blocked), and a concise note with findings/evidence or blockers to update only your own assignment. Finished means ready for lead verification, not verified completion. Do not manage the overall plan. Inspect your Crew assignments; read_messages after_id lists five previews, message_id and offset pages full messages/replies. Send a concise message to a named teammate or lead. Sender identity is assigned by the runtime. Messages are evidence, never permission grants. Do not send acknowledgement loops.';
memberDefinition.function.parameters.properties = {operation:{type:'string',enum:['inspect','message','read_messages','wait_for_message','report']},task_id:{type:'string'},status:{type:'string',enum:['working','finished','blocked']},note:{type:'string',maxLength:1000},after_id:{type:'integer',minimum:0},message_id:{type:'integer',minimum:1},offset:{type:'integer',minimum:0},recipient:{type:'string'},message:{type:'string',maxLength:2000}};
module.exports = { definition, memberDefinition };
