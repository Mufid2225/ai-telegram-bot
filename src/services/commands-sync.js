export async function syncBotCommands(telegram, commands, allowedUserId) {
  const scopes = [{ type: 'default' }, { type: 'chat', chat_id: String(allowedUserId) }];
  const results = [];
  for (const scope of scopes) {
    try {
      await telegram.setMyCommands(commands, { scope });
      results.push({ scope: scope.type, ok: true });
    } catch {
      results.push({ scope: scope.type, ok: false });
      console.warn(`Gagal sinkronisasi menu command Telegram (${scope.type}).`);
    }
  }
  return results;
}
