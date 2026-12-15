'use strict';
// Trusted, process-only identities. No renderer/model can register authority.
const owners=new Map();
function register(id,parentSessionId){if(owners.has(id))throw new Error('Side chat already exists.');owners.set(id,parentSessionId);}
function parent(id){return owners.get(id)||null;}
function project(id){const owner=parent(id);if(!owner)return undefined;require('./sessionDeletion').assertAvailable(owner);return require('./db').db.prepare('SELECT p.* FROM projects p JOIN sessions s ON s.project_id=p.id WHERE s.id=?').get(owner)||null;}
function forget(id){require('./lspExecutionContext').forget(id);owners.delete(id);}
module.exports={register,parent,project,forget};
