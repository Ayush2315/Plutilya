const incomingGroups = `json_each(NEW.payload, '$.groups')`;
const removedGroups = `SELECT value FROM json_each(NEW.payload, '$.removed')`;

export const GROUP_ROSTER_SQL = `
  CREATE TABLE IF NOT EXISTS group_roster_versions (
    sync_id TEXT PRIMARY KEY, revision TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS group_roster_batch (payload TEXT NOT NULL CHECK (json_valid(payload)));
  CREATE TRIGGER IF NOT EXISTS apply_group_roster_batch AFTER INSERT ON group_roster_batch BEGIN
    DELETE FROM group_members WHERE invite_status <> 'queued' AND group_id IN (
      SELECT id FROM groups WHERE remote_creator_id IS NULL AND sync_id IN (${removedGroups})
    ) AND friend_id IN (SELECT id FROM friends WHERE cloud_user_id IS NOT NULL);
    DELETE FROM groups WHERE remote_creator_id IS NOT NULL AND sync_id IN (${removedGroups});
    DELETE FROM group_roster_versions WHERE sync_id IN (${removedGroups});

    INSERT INTO groups (name, sync_id, remote_creator_id)
      SELECT json_extract(entry.value, '$.group_name'), json_extract(entry.value, '$.group_sync_id'),
        nullif(json_extract(entry.value, '$.owner_id'), json_extract(NEW.payload, '$.actor'))
      FROM ${incomingGroups} entry WHERE NOT EXISTS (
        SELECT 1 FROM groups g WHERE g.sync_id = json_extract(entry.value, '$.group_sync_id')
      );

    INSERT INTO friends(name, cloud_user_id, connection_status)
      SELECT coalesce(min(json_extract(member.value, '$.name')), 'Group member'), json_extract(member.value, '$.id'), 'group_only'
      FROM ${incomingGroups} entry, json_each(entry.value, '$.members') member
      WHERE json_extract(member.value, '$.id') <> json_extract(NEW.payload, '$.actor') AND NOT EXISTS (
        SELECT 1 FROM friends f WHERE f.cloud_user_id = json_extract(member.value, '$.id')
      ) GROUP BY json_extract(member.value, '$.id');

    DELETE FROM group_members WHERE invite_status <> 'queued' AND EXISTS (
      SELECT 1 FROM groups g JOIN ${incomingGroups} entry ON g.sync_id = json_extract(entry.value, '$.group_sync_id')
      JOIN friends f ON f.id = group_members.friend_id
      WHERE g.id = group_members.group_id AND f.cloud_user_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM json_each(entry.value, '$.members') member WHERE json_extract(member.value, '$.id') = f.cloud_user_id
      )
    );

    INSERT INTO group_members(group_id, friend_id, invite_status)
      SELECT g.id, f.id, json_extract(member.value, '$.status')
      FROM ${incomingGroups} entry
      JOIN groups g ON g.sync_id = json_extract(entry.value, '$.group_sync_id')
      JOIN json_each(entry.value, '$.members') member
      JOIN friends f ON f.id = (SELECT min(peer.id) FROM friends peer WHERE peer.cloud_user_id = json_extract(member.value, '$.id'))
      WHERE f.cloud_user_id <> json_extract(NEW.payload, '$.actor')
      ON CONFLICT(group_id, friend_id) DO UPDATE SET invite_status = excluded.invite_status
      WHERE group_members.invite_status IS NOT excluded.invite_status;

    INSERT INTO group_roster_versions (sync_id, revision)
      SELECT json_extract(entry.value, '$.group_sync_id'), json_extract(entry.value, '$.revision') FROM ${incomingGroups} entry WHERE true
      ON CONFLICT(sync_id) DO UPDATE SET revision = excluded.revision;
    DELETE FROM group_roster_batch WHERE rowid = NEW.rowid;
  END;
`;
