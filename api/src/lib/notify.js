/**
 * Notificações para fora do painel (Telegram). Configuram-se em Definições → Notificações:
 * o token de um bot (@BotFather) e o chat para onde ele escreve (o teu id ou o de um grupo).
 * Os alertas dos discos vão sempre (se o Telegram estiver configurado); os de segurança só se escolhido.
 */
import { S } from '../settings.js';

export const notifyConfigured = () => !!(S.notify.telegramToken && S.notify.telegramChat);

/** envia uma mensagem → { ok, error } (nunca lança) */
export async function notify(text, { token = S.notify.telegramToken, chat = S.notify.telegramChat } = {}) {
  if (!token || !chat) return { ok: false, error: 'O Telegram não está configurado (falta o token do bot ou o chat).' };
  const body = { chat_id: chat, text: `${S.siteName || 'MOVIESFLIX'} · ${text}`.slice(0, 4000), disable_web_page_preview: true };
  try {
    const r = await fetch(`https://api.telegram.org/bot${encodeURIComponent(token)}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) return { ok: false, error: j.description ? `Telegram: ${j.description}` : `Telegram respondeu ${r.status}` };
    return { ok: true };
  } catch (e) {
    const error = e.name === 'TimeoutError' ? 'O Telegram não respondeu em 10 s'
      : `Não consegui ligar ao Telegram (${e.cause?.code || e.message}) — o servidor tem saída para a internet?`;
    console.warn('[notify] não enviado:', error);
    return { ok: false, error };
  }
}
