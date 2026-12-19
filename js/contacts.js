import { normalizeUsername, translateError } from './auth.js';

/**
 * Searches for a single user by exact username via privacy-preserving RPC.
 * Never lists or exposes the full user directory.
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
 * Loads ONLY the current user's accepted contacts and pending requests.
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

  if (!contactRows || contactRows.length === 0) {
    return { accepted: [], incoming: [], outgoing: [] };
  }

  const peerIds = Array.from(
    new Set(
      contactRows.map((row) =>
        row.requester_id === myId ? row.addressee_id : row.requester_id
      )
    )
  );

  const { data: profiles, error: profilesError } = await supabase
    .from('profiles')
    .select('id, username, display_name, avatar_type, avatar_value, avatar_color, is_online, last_seen')
    .in('id', peerIds);

  if (profilesError) {
    throw new Error(translateError(profilesError));
  }

  const profileMap = new Map((profiles || []).map((p) => [p.id, p]));

  // Fetch recent messages involving me to populate previews & unread counts
  const { data: recentMsgs } = await supabase
    .from('messages')
    .select('id, sender_id, receiver_id, content, is_read, created_at')
    .or(`sender_id.eq.${myId},receiver_id.eq.${myId}`)
    .order('created_at', { ascending: false })
    .limit(300);

  const lastMessageMap = new Map();
  const unreadCountMap = new Map();

  for (const msg of recentMsgs || []) {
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

  for (const row of contactRows) {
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

  // Sort accepted contacts by most recent message
  accepted.sort((a, b) => {
    const tA = a.lastMessage ? new Date(a.lastMessage.created_at).getTime() : 0;
    const tB = b.lastMessage ? new Date(b.lastMessage.created_at).getTime() : 0;
    return tB - tA;
  });

  return { accepted, incoming, outgoing };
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
