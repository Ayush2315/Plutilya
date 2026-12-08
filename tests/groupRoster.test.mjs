import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { GROUP_ROSTER_SQL } from '../src/db/groupRosterSql.ts';

test('group batches preserve local contacts, avoid duplicates, and apply membership removals', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys = ON;
    CREATE TABLE groups (id INTEGER PRIMARY KEY, name TEXT NOT NULL, sync_id TEXT, remote_creator_id TEXT);
    CREATE TABLE friends (id INTEGER PRIMARY KEY, name TEXT NOT NULL, cloud_user_id TEXT, connection_status TEXT NOT NULL);
    CREATE TABLE group_members (group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE, friend_id INTEGER REFERENCES friends(id),
      invite_status TEXT NOT NULL, PRIMARY KEY(group_id, friend_id));
    INSERT INTO groups VALUES (1, 'Local group', 'local_group', NULL);
    INSERT INTO friends VALUES (1, 'Local contact', NULL, 'accepted'), (2, 'Bob', 'bob', 'accepted');
    INSERT INTO group_members VALUES (1, 1, 'accepted'), (1, 2, 'queued');
    ${GROUP_ROSTER_SQL}`);

  const group = { group_sync_id: 'remote_group', group_name: 'Remote group', owner_id: 'bob', revision: 'r1', members: [
    { id: 'alice', name: 'Alice', status: 'accepted' }, { id: 'bob', name: 'Bob', status: 'accepted' },
    { id: 'cara', name: 'Cara', status: 'accepted' },
  ] };
  const apply = (groups, removed = []) => db.prepare('INSERT INTO group_roster_batch(payload) VALUES (?)')
    .run(JSON.stringify({ actor: 'alice', groups, removed }));
  apply([group]);
  apply([group]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM friends WHERE cloud_user_id='bob'").get().n, 1);
  assert.equal(db.prepare("SELECT connection_status FROM friends WHERE cloud_user_id='cara'").get().connection_status, 'group_only');
  assert.equal(db.prepare('SELECT count(*) AS n FROM group_members WHERE group_id <> 1').get().n, 2);
  apply([{ ...group, revision: 'r2', members: group.members.filter(({ id }) => id !== 'cara') }]);
  assert.equal(db.prepare('SELECT count(*) AS n FROM group_members WHERE group_id <> 1').get().n, 1);
  apply([], ['remote_group']);
  assert.equal(db.prepare('SELECT count(*) AS n FROM groups').get().n, 1);
  assert.equal(db.prepare('SELECT count(*) AS n FROM group_members WHERE group_id = 1').get().n, 2);
  assert.equal(db.prepare('SELECT count(*) AS n FROM group_roster_versions').get().n, 0);
  db.close();
});
