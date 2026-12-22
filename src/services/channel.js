export async function inspectChannel(api, channelId) {
  const id = String(channelId || "").trim();
  if (!/^-100\d+$/.test(id)) throw new Error("ID channel belum dikonfigurasi atau tidak valid.");
  const chat = await api.getChat(id);
  if (chat.type !== "channel" || String(chat.id) !== id) throw new Error("Tujuan bukan channel yang dikonfigurasi.");
  const me = await api.getMe();
  const member = await api.getChatMember(id, me.id);
  if (member.status !== "creator" && !(member.status === "administrator" && member.can_post_messages)) throw new Error("Bot belum memiliki izin posting channel.");
  return { id, title: String(chat.title || "Channel"), canPost: true };
}
