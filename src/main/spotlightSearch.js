'use strict';
const { searchTerms, excerpt } = require('./messageSearch');
function searchSpotlight(connection, { query, projectId = null, cursor = null } = {}) {
  const terms = searchTerms(query);
  if (projectId !== null && (typeof projectId !== 'string' || !projectId || projectId.includes('\0'))) throw new Error('Invalid search workspace.');
  if (cursor !== null && (!Number.isSafeInteger(cursor.id) || cursor.id < 1 || ![1,2,3].includes(cursor.score))) throw new Error('Invalid search cursor.');
  if (!terms.length) return { matches: [], cursor: null };
  const params = { phrase: terms.join(' '), projectId, score: cursor?.score ?? 4, id: cursor?.id ?? Number.MAX_SAFE_INTEGER };
  terms.forEach((term,i)=>{params['term'+i]=term;});
  const any = terms.map((_,i)=>`instr(lower(body), @term${i}) > 0`).join(' OR ');
  const all = terms.map((_,i)=>`instr(lower(body), @term${i}) > 0`).join(' AND ');
  const rows = connection.prepare(`WITH sources AS (
    SELECT m.id,m.session_id,m.role,m.created_at,s.project_id,s.title AS session_title,
      COALESCE(m.content,'') AS body, NULL AS saved_variant_index
    FROM messages m JOIN sessions s ON s.id=m.session_id
    WHERE m.role IN ('user','assistant') AND (@projectId IS NULL OR s.project_id=@projectId)
    UNION ALL
    SELECT m.id,m.session_id,m.role,m.created_at,s.project_id,s.title,
      json_extract(v.value,'$.content') AS body, CAST(v.key AS INTEGER)
    FROM messages m JOIN sessions s ON s.id=m.session_id,
      json_each(CASE WHEN json_valid(m.variants) THEN m.variants ELSE '[]' END) v
    WHERE m.role IN ('user','assistant') AND (@projectId IS NULL OR s.project_id=@projectId)
  ), scored AS (
    SELECT *, CASE WHEN instr(lower(body),@phrase)>0 THEN 3 WHEN ${all} THEN 2 ELSE 1 END AS score
    FROM sources WHERE ${any}
  ), ranked AS (
    SELECT *, ROW_NUMBER() OVER (PARTITION BY id ORDER BY score DESC, saved_variant_index ASC) AS choice FROM scored
  ) SELECT * FROM ranked WHERE choice=1 AND (score < @score OR (score=@score AND id < @id))
    ORDER BY score DESC,id DESC LIMIT 6`).all(params);
  const hasMore = rows.length > 5;
  const matches = rows.slice(0,5).map(({body,choice,score,saved_variant_index,...row})=>({ ...row, excerpt: excerpt(body,terms), ...(saved_variant_index == null ? {} : {saved_variant_index}) }));
  const last = rows[Math.min(rows.length,5)-1];
  return { matches, cursor: hasMore ? { id:last.id,score:last.score } : null };
}
module.exports = { searchSpotlight };

function searchChatTitles(connection, { query = '', projectId = null, cursor = null } = {}) {
  const terms = searchTerms(query);
  if (projectId !== null && (typeof projectId !== 'string' || !projectId || projectId.includes('\0'))) throw new Error('Invalid search workspace.');
  if (cursor !== null && (typeof cursor.id !== 'string' || typeof cursor.at !== 'string' || ![0,1,2,3].includes(cursor.score))) throw new Error('Invalid title search cursor.');
  const params = { projectId, score: cursor?.score ?? 4, at: cursor?.at ?? '', id: cursor?.id ?? '', ...(terms.length ? { phrase: terms.join(' ') } : {}) };
  terms.forEach((term,i) => { params['term'+i]=term; });
  const predicates = terms.map((_,i)=>`instr(lower(COALESCE(title,'Untitled chat')), @term${i})>0`);
  const score = terms.length ? `CASE WHEN instr(lower(COALESCE(title,'Untitled chat')),@phrase)>0 THEN 3 WHEN ${predicates.join(' AND ')} THEN 2 ELSE 1 END` : '0';
  // Empty queries show recent chats; title searches never inspect message bodies.
  const rows = connection.prepare(`WITH ranked AS (
    SELECT id,title,project_id,COALESCE(last_active_at,'') AS at,${score} AS score
    FROM sessions WHERE (@projectId IS NULL OR project_id=@projectId)
    ${terms.length ? 'AND ('+predicates.join(' OR ')+')' : ''}
  ) SELECT * FROM ranked WHERE score < @score OR
    (score=@score AND (at < @at OR (at=@at AND id < @id)))
    ORDER BY score DESC,at DESC,id DESC LIMIT 6`).all(params);
  const matches = rows.slice(0,5).map(({score,at,...row})=>row);
  const last = rows[4];
  return { matches, cursor: rows.length > 5 ? { id:last.id,at:last.at,score:last.score } : null };
}
module.exports.searchChatTitles = searchChatTitles;
