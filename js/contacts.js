import { AVATAR_COLORS, normalizeUsername, translateError } from './auth.js';

/**
 * Exact-match user lookup via privacy-preserving RPC (no public directory).
 */
export async function searchExactUsername(supabase, rawUsername) {
  const clean = normalizeUsername(rawUsername);
  if (clean.length < 2) {
    throw new Error('لطفاً نام کاربری دقیق را وارد کنید (حداقل ۲ حرف).');
  }

  const { data, error } = await supabase.rpc('find_user_by_username', {
    p_username: clean
  });

  if (error) {
    throw new Error(translateError(error));
  }

  return Array.isArray(data) && data.length > 0 ? data[0] : null;
}

/**
 * Loads ONLY the current user's accepted contacts, pending requests, and Saved Messages preview.
 */
export async function fetchContactsAndRequests(supabase, myId) {
  const { data: contactRows, error: contactsError } = await supabase
    .from('contacts')
    .select('*')
    .or(`requester_id.eq.${myId},addressee_id.eq.${myId}`)
    .neq('status', 'rejected')
    .order('updated_at', { ascending: false });

  if (contactsError) {
    throw new Error(translateError(contactsError));
  }

  const peerIds = Array.from(
    new Set(
      (contactRows || []).map((row) =>
        row.requester_id === myId ? row.addressee_id : row.requester_id
      )
    )
  );

  let profileMap = new Map();
  if (peerIds.length > 0) {
    const { data: profiles, error: profilesError } = await supabase
      .from('profiles')
      .select('id, username, display_name, avatar_type, avatar_value, avatar_color, is_online, last_seen')
      .in('id', peerIds);

    if (profilesError) {
      throw new Error(translateError(profilesError));
    }
    profileMap = new Map((profiles || []).map((p) => [p.id, p]));
  }

  const { data: recentMsgs } = await supabase
    .from('messages')
    .select('id, sender_id, receiver_id, content, message_type, is_deleted, is_read, created_at')
    .is('group_id', null)
    .or(`sender_id.eq.${myId},receiver_id.eq.${myId}`)
    .order('created_at', { ascending: false })
    .limit(400);

  const lastMessageMap = new Map();
  const unreadCountMap = new Map();
  let savedLastMessage = null;

  for (const msg of recentMsgs || []) {
    if (msg.sender_id === myId && msg.receiver_id === myId) {
      if (!savedLastMessage) savedLastMessage = msg;
      continue;
    }
    const peerId = msg.sender_id === myId ? msg.receiver_id : msg.sender_id;
    if (!lastMessageMap.has(peerId)) {
      lastMessageMap.set(peerId, msg);
    }
    if (msg.receiver_id === myId && !msg.is_read) {
      unreadCountMap.set(peerId, (unreadCountMap.get(peerId) || 0) + 1);
    }
  }

  const accepted = [];
  const incoming = [];
  const outgoing = [];

  for (const row of contactRows || []) {
    const isRequester = row.requester_id === myId;
    const peerId = isRequester ? row.addressee_id : row.requester_id;
    const peer = profileMap.get(peerId);
    if (!peer) continue;

    if (row.status === 'accepted') {
      accepted.push({
        contactRowId: row.id,
        peer,
        lastMessage: lastMessageMap.get(peerId) || null,
        unreadCount: unreadCountMap.get(peerId) || 0
      });
    } else if (row.status === 'pending') {
      if (isRequester) {
        outgoing.push({ contactRowId: row.id, peer });
      } else {
        incoming.push({ contactRowId: row.id, peer });
      }
    }
  }

  accepted.sort((a, b) => {
    const tA = a.lastMessage ? new Date(a.lastMessage.created_at).getTime() : 0;
    const tB = b.lastMessage ? new Date(b.lastMessage.created_at).getTime() : 0;
    return tB - tA;
  });

  return { accepted, incoming, outgoing, savedLastMessage };
}

export async function sendContactRequest(supabase, myId, targetUserId) {
  if (myId === targetUserId) {
    throw new Error('نمی‌توانید خودتان را به لیست مخاطبین اضافه کنید.');
  }

  const { error } = await supabase.from('contacts').insert({
    requester_id: myId,
    addressee_id: targetUserId,
    status: 'pending'
  });

  if (error) {
    const msg = String(error.message || '').toLowerCase();
    if (msg.includes('duplicate') || msg.includes('unique')) {
      throw new Error('درخواست اتصال یا مخاطب برای این کاربر قبلاً ثبت شده است.');
    }
    throw new Error(translateError(error));
  }
}

export async function acceptContactRequest(supabase, contactRowId) {
  const { error } = await supabase
    .from('contacts')
    .update({ status: 'accepted' })
    .eq('id', contactRowId);

  if (error) {
    throw new Error(translateError(error));
  }
}

export async function removeContactOrRequest(supabase, contactRowId) {
  const { error } = await supabase
    .from('contacts')
    .delete()
    .eq('id', contactRowId);

  if (error) {
    throw new Error(translateError(error));
  }
}

/* ================= PRIVATE GROUPS ================= */

export async function fetchMyGroups(supabase, myId) {
  const { data: memberships, error: memErr } = await supabase
    .from('group_members')
    .select('group_id, role')
    .eq('user_id', myId);

  if (memErr) throw new Error(translateError(memErr));
  if (!memberships || memberships.length === 0) return [];

  const groupIds = memberships.map((m) => m.group_id);
  const myRoleMap = new Map(memberships.map((m) => [m.group_id, m.role]));

  const [{ data: groups, error: grpErr }, { data: allMembers, error: allMemErr }, { data: recentGroupMsgs }] =
    await Promise.all([
      supabase.from('groups').select('*').in('id', groupIds).order('updated_at', { ascending: false }),
      supabase.from('group_members').select('group_id, user_id, role').in('group_id', groupIds),
      supabase
        .from('messages')
        .select('id, group_id, sender_id, content, message_type, is_deleted, created_at')
        .in('group_id', groupIds)
        .order('created_at', { ascending: false })
        .limit(200)
    ]);

  if (grpErr) throw new Error(translateError(grpErr));
  if (allMemErr) throw new Error(translateError(allMemErr));

  const memberIds = Array.from(new Set((allMembers || []).map((m) => m.user_id)));
  let profileMap = new Map();
  if (memberIds.length > 0) {
    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, username, display_name, avatar_type, avatar_value, avatar_color, is_online')
      .in('id', memberIds);
    profileMap = new Map((profiles || []).map((p) => [p.id, p]));
  }

  const lastMsgMap = new Map();
  for (const msg of recentGroupMsgs || []) {
    if (!lastMsgMap.has(msg.group_id)) {
      lastMsgMap.set(msg.group_id, msg);
    }
  }

  return (groups || []).map((g) => {
    const members = (allMembers || [])
      .filter((m) => m.group_id === g.id)
      .map((m) => ({
        role: m.role,
        profile: profileMap.get(m.user_id) || { id: m.user_id, username: 'کاربر', display_name: 'کاربر' }
      }));

    return {
      ...g,
      myRole: myRoleMap.get(g.id) || 'member',
      members,
      lastMessage: lastMsgMap.get(g.id) || null
    };
  });
}

export async function createPrivateGroup(supabase, myId, name, memberIds = []) {
  const cleanName = String(name || '').trim();
  if (cleanName.length < 2) {
    throw new Error('نام گروه باید حداقل ۲ حرف باشد.');
  }

  const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
  const { data: group, error: grpErr } = await supabase
    .from('groups')
    .insert({ name: cleanName, avatar_color: color, created_by: myId })
    .select()
    .single();

  if (grpErr) throw new Error(translateError(grpErr));

  const uniqueMemberIds = Array.from(new Set(memberIds.filter((id) => id && id !== myId)));
  const rows = [
    { group_id: group.id, user_id: myId, role: 'admin' },
    ...uniqueMemberIds.map((uid) => ({ group_id: group.id, user_id: uid, role: 'member' }))
  ];

  const { error: memErr } = await supabase.from('group_members').insert(rows);
  if (memErr) throw new Error(translateError(memErr));

  return group;
}

export async function addMemberToGroup(supabase, groupId, userId) {
  const { error } = await supabase
    .from('group_members')
    .insert({ group_id: groupId, user_id: userId, role: 'member' });

  if (error) throw new Error(translateError(error));
}

export async function removeMemberFromGroup(supabase, groupId, userId) {
  const { error } = await supabase
    .from('group_members')
    .delete()
    .eq('group_id', groupId)
    .eq('user_id', userId);

  if (error) throw new Error(translateError(error));
}

export async function deletePrivateGroup(supabase, groupId) {
  const { error } = await supabase.from('groups').delete().eq('id', groupId);
  if (error) throw new Error(translateError(error));
}
